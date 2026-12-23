// @story 11.1
// @implements AC-01, AC-02, AC-03, AC-04 (Daemon /api/v1/bot-fleet/execute & /api/v1/bot-fleet/providers/status)
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

use axum::{
    body::Bytes,
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use bot_fleet::adapters::{
    apply_resume_args_to_spec, apply_session_id_arg_if_supported, parse_cli_structured_output,
    ByosAuthProfileLock,
};
use bot_fleet::byok_gateway::{WireToolCall, WireToolDefinition};
use bot_fleet::posix_sandbox::NodeCliSandboxSpec;
use bot_fleet::{
    canonical_provider_id, normalize_upstream_model_id, validate_model_id, validate_session_id,
    BotFleetError, ByokCredential, ByokGatewayRouter, ByokWireContext, CliAdapterRegistry,
    CliAdapterStatusDto, CooldownTracker, PgidProcessSupervisor, PostExecutionNormalizer,
    PromptCacheHints, ProviderCooldownDto, VisionMediaPart, WireTurnMessage,
    CANONICAL_BYOK_PROVIDERS,
};
use chrono::Utc;
use domain::HarnessError;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;
use uuid::Uuid;
use zeroize::Zeroizing;

use super::chat_cas_storage::default_project_id_for_tenant;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::models_registry::load_tenant_model_registry;
use super::orchestrator::{
    compile_orchestrator_turn_prompt_with_trace_and_model, infer_turn_phase,
    load_session_conversation_history, shared_write_actor_for_pool, SkillTraceSummary,
};
use super::support_telemetry::{
    classify_jit_skill_hit, classify_visibility_bucket, record_daemon_crash_nonblocking,
    record_harness_usage_events_v2_nonblocking, HarnessSessionDiagDelta, HarnessSessionDiagV2Extra,
    HarnessUsageEventInput,
};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, FlowPrincipal, LegacyAuthKind, VerifiedLegacyIngress,
};
use crate::vault::VaultStore;

const MAX_EXECUTE_BODY_BYTES: usize = 262_144;
const MAX_PROMPT_LEN: usize = 120_000;
const MIN_TIMEOUT_MS: u64 = 500;
const MAX_TIMEOUT_MS: u64 = 3_600_000;
const DEFAULT_TIMEOUT_MS: u64 = 900_000;
const MAX_CONCURRENT_BYOS_EXECUTIONS: usize = 8;

fn gateway_cooldowns() -> CooldownTracker {
    static TRACKER: OnceLock<CooldownTracker> = OnceLock::new();
    TRACKER.get_or_init(CooldownTracker::new).clone()
}

fn byos_concurrency_semaphore() -> Arc<Semaphore> {
    static SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
    Arc::clone(SEM.get_or_init(|| Arc::new(Semaphore::new(MAX_CONCURRENT_BYOS_EXECUTIONS))))
}

/// Per-CLI BYOS compliance mutex (`concurrency = 1` per local CLI subscription adapter) so personal
/// CLI subscriptions (`claude`, `codex`, `gemini`, `copilot`) never fire parallel bursts that risk
/// provider anti-abuse throttling while still allowing local user-initiated subprocess execution.
fn byos_per_adapter_semaphore(
    tenant_id: &str,
    profile_key: &str,
    adapter_id: &str,
) -> Arc<Semaphore> {
    static MAP: OnceLock<std::sync::Mutex<BTreeMap<String, Arc<Semaphore>>>> = OnceLock::new();
    let map = MAP.get_or_init(|| std::sync::Mutex::new(BTreeMap::new()));
    let key = format!(
        "{}::{}::{}",
        tenant_id.trim().to_ascii_lowercase(),
        profile_key.trim().to_ascii_lowercase(),
        adapter_id.trim().to_ascii_lowercase()
    );
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(key)
            .or_insert_with(|| Arc::new(Semaphore::new(1))),
    )
}

pub fn shared_cooldown_tracker() -> CooldownTracker {
    gateway_cooldowns()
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
pub struct BotFleetExecuteRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    pub session_id: String,
    #[serde(default)]
    pub node_id: Option<String>,
    #[serde(default)]
    pub capsule_id: Option<String>,
    #[serde(default)]
    pub tool_mode: Option<String>,
    #[serde(default)]
    pub persist_history: Option<bool>,
    #[serde(default = "default_exec_mode")]
    pub mode: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub adapter_id: Option<String>,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub attachment_ids: Option<Vec<String>>,
    #[serde(default)]
    pub portal_key: Option<String>,
    pub prompt: String,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub web_research_enabled: Option<bool>,
    #[serde(default)]
    pub agy_allow_web_search: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotFleetCancelRequest {
    pub session_id: String,
    #[serde(default)]
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFleetCancelData {
    pub cancelled: bool,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub killed_pgid: Option<i32>,
}

fn default_exec_mode() -> String {
    "auto".to_string()
}

fn default_timeout_ms() -> u64 {
    DEFAULT_TIMEOUT_MS
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReactTraceStep {
    pub step: u8,
    pub phase: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    pub summary: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFleetExecuteData {
    pub execution_id: String,
    pub mode: String,
    pub adapter_id: Option<String>,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub normalized_content: String,
    pub extracted_json: Option<serde_json::Value>,
    pub ansi_sequences_stripped: usize,
    pub json_blocks_extracted: usize,
    pub svg_viewboxes_injected: usize,
    pub cooldown_applied: bool,
    pub failover_providers: Vec<String>,
    pub pgid_reaped: bool,
    pub timed_out: bool,
    pub duration_ms: u64,
    pub executed_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_trace: Option<SkillTraceSummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub react_trace: Vec<ReactTraceStep>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ui_events: Vec<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub non_vision_attachment_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFleetProvidersStatusData {
    pub sandbox_protocol: String,
    pub session_dir_isolated: bool,
    pub adapter_count: usize,
    pub ready_adapter_count: usize,
    pub adapters: Vec<CliAdapterStatusDto>,
    pub byok_providers: Vec<ProviderCooldownDto>,
    pub checked_at: String,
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

pub(super) fn error_response(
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

pub(super) fn ok_response<T: Serialize>(data: T, request_id: String) -> Response {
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

/// Resolves authenticated principal and explicitly rejects non-superadmin legacy Bearer tokens (defense-in-depth C-01).
pub(super) fn resolve_principal<'a>(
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
                "Bot fleet routes require verified session token, loopback HMAC, or superadmin Bearer",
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

pub(super) fn require_write_role(
    principal: &FlowPrincipal,
    request_id: &str,
) -> Result<(), Response> {
    if !matches!(
        principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    ) {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Execution requires editor or admin role",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

pub(super) fn verify_project_access(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    caller: Option<&VerifiedLegacyIngress>,
    principal: &FlowPrincipal,
    request_id: &str,
) -> Result<String, Response> {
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
    let tenant_id: String = conn
        .query_row(
            "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![trimmed],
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

    Ok(tenant_id)
}

/// Resolves tenant and ensures the tenant-scoped default workbench project exists for standalone
/// `POST /api/v1/bot-fleet/execute` calls (omitting `projectId`), enforcing session tenant isolation.
fn ensure_standalone_project_access(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    session_id: &str,
    request_id: &str,
) -> Result<(String, String), Response> {
    let tenant_id = principal.tenant_id.trim();
    if tenant_id.is_empty() {
        return Err(error_response(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing verified tenant identity",
            None,
            None,
            request_id.to_string(),
        ));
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

    let existing_session_tenant: Option<String> = conn
        .query_row(
            "SELECT tenant_id FROM chat_sessions WHERE id = ?1",
            params![session_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| {
            error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Failed to verify session ownership",
                Some("sessionId".to_string()),
                None,
                request_id.to_string(),
            )
        })?;
    if let Some(row_tenant) = existing_session_tenant {
        if row_tenant.trim() != tenant_id {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "SESSION_TENANT_MISMATCH",
                "Cross-tenant session access forbidden",
                Some("sessionId".to_string()),
                None,
                request_id.to_string(),
            ));
        }
    }

    let (def_project_id, def_slug) = default_project_id_for_tenant(tenant_id);
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM projects WHERE id = ?1",
            params![def_project_id],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    if exists.is_none() {
        let now_ms = Utc::now().timestamp_millis();
        let workspace_root = format!("__workbench_default_ws__/{def_project_id}");
        let _ = conn.execute(
            "INSERT OR IGNORE INTO projects (id, slug, name, workspace_root, product_brief, tenant_id, provenance, status, created_at, updated_at)
             VALUES (?1, ?2, 'Workbench Default', ?3, '', ?4, 'scratch', 'ACTIVE', ?5, ?5)",
            params![def_project_id, def_slug, workspace_root, tenant_id, now_ms],
        );
    }

    Ok((tenant_id.to_string(), def_project_id))
}

pub(crate) fn credential_storage_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some((base, label)) = trimmed.split_once("::") {
        let base_key = credential_storage_key(base);
        let clean_lbl = label.trim().to_ascii_lowercase();
        if !clean_lbl.is_empty() {
            return format!("{base_key}::{clean_lbl}");
        }
        return base_key;
    }
    let low = trimmed.to_ascii_lowercase();
    if matches!(
        low.as_str(),
        "gemini_decision_1" | "gemini-decision-1" | "google_ai_studio"
    ) {
        "gemini_decision_1".to_string()
    } else {
        canonical_provider_id(&low)
    }
}

#[derive(Debug, Clone)]
struct ActiveByosAccountBinding {
    id: String,
    account_label: String,
    profile_key: String,
    profile_isolation_mode: String,
    credential_ref: String,
    cooldown_until: Option<i64>,
}

fn load_active_byos_account_for_adapter(
    state: &DaemonAppState,
    tenant_id: &str,
    adapter_id: &str,
) -> Option<ActiveByosAccountBinding> {
    let canon = bot_fleet::canonical_byos_flagship_provider_id(adapter_id);
    let conn = state.registry.pool().connection().ok()?;
    conn.query_row(
        "SELECT id, account_label, profile_key, profile_isolation_mode, credential_ref, cooldown_until
         FROM byos_accounts
         WHERE tenant_id = ?1 AND (provider_id = ?2 OR provider_id = ?3) AND is_active = 1
         LIMIT 1",
        params![tenant_id, adapter_id, canon],
        |r| {
            Ok(ActiveByosAccountBinding {
                id: r.get(0)?,
                account_label: r.get(1)?,
                profile_key: r.get(2)?,
                profile_isolation_mode: r.get(3)?,
                credential_ref: r.get(4)?,
                cooldown_until: r.get(5)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

fn persist_byos_account_rate_limit(
    state: &DaemonAppState,
    tenant_id: &str,
    provider_id: &str,
    cooldown_secs: u64,
    error_code: &str,
) -> i64 {
    let now_ms = Utc::now().timestamp_millis();
    let until_ms = now_ms + (cooldown_secs.max(1) as i64) * 1000;
    let canon = bot_fleet::canonical_byos_flagship_provider_id(provider_id);
    match state.registry.pool().connection() {
        Ok(conn) => {
            if let Err(err) = conn.execute(
                "UPDATE byos_accounts
                 SET cooldown_until = ?1, last_error_code = ?2, updated_at = ?3
                 WHERE tenant_id = ?4 AND (provider_id = ?5 OR provider_id = ?6) AND is_active = 1",
                params![until_ms, error_code, now_ms, tenant_id, provider_id, canon],
            ) {
                eprintln!(
                    "[bot-fleet] WARN persist_byos_account_rate_limit update failed for tenant={tenant_id} provider={provider_id} canonical={canon}: {err}"
                );
            }
        }
        Err(err) => {
            eprintln!(
                "[bot-fleet] WARN persist_byos_account_rate_limit pool error for tenant={tenant_id} provider={provider_id} canonical={canon}: {err}"
            );
        }
    }
    let cd_tracker = gateway_cooldowns();
    cd_tracker.record_rate_limit(
        tenant_id,
        &canon,
        Some(cooldown_secs.max(1)),
        Some(format!("BYOS {error_code} rate limited")),
    );
    if canon != provider_id {
        cd_tracker.record_rate_limit(
            tenant_id,
            provider_id,
            Some(cooldown_secs.max(1)),
            Some(format!("BYOS {error_code} rate limited")),
        );
    }
    until_ms
}

fn persist_live_gateway_cooldowns_for_tenant(state: &DaemonAppState, tenant_id: &str) {
    let records: Vec<bot_fleet::byok_gateway::PersistedCooldownRecord> = gateway_cooldowns()
        .export_live_records()
        .into_iter()
        .filter(|r| r.tenant_id == tenant_id)
        .collect();
    if records.is_empty() {
        return;
    }
    let Ok(conn) = state.registry.pool().connection() else {
        return;
    };
    let now_ms = Utc::now().timestamp_millis();
    for rec in records {
        let canon = bot_fleet::canonical_byos_flagship_provider_id(&rec.provider_id);
        let storage_key = credential_storage_key(&rec.provider_id);
        let _ = conn.execute(
            "UPDATE byos_accounts
             SET cooldown_until = MAX(COALESCE(cooldown_until, 0), ?1),
                 last_error_code = COALESCE(?2, last_error_code),
                 updated_at = ?3
             WHERE tenant_id = ?4 AND (provider_id = ?5 OR provider_id = ?6 OR provider_id = ?7) AND is_active = 1",
            params![
                rec.until_epoch_ms,
                rec.last_error.as_deref(),
                now_ms,
                tenant_id,
                rec.provider_id,
                canon,
                storage_key,
            ],
        );
    }
}

fn is_rate_limit_error_text(text: &str) -> bool {
    let low = text.to_ascii_lowercase();
    low.contains("429")
        || low.contains("rate limit")
        || low.contains("rate_limit")
        || low.contains("too many requests")
        || low.contains("quota exceeded")
}

/// Loads tenant-scoped BYOK credentials strictly allowlisted to `CANONICAL_BYOK_PROVIDERS`
/// (plus distinct `gemini_decision_1` Decision Engine slot) from encrypted `VaultStore`,
/// in-memory `RamVaultStore`, and active `byos_accounts` rows (`is_active = 1`).
pub(crate) fn load_tenant_byok_credentials(
    state: &DaemonAppState,
    tenant_id: &str,
) -> (Vec<ByokCredential>, Vec<String>) {
    let ws_root = state.registry.pool().workspace_root();
    let store = VaultStore::from_workspace_root(ws_root);
    let mut endpoints: BTreeMap<String, (Option<String>, Option<String>)> = BTreeMap::new();
    let mut configured_names: Vec<String> = Vec::new();
    let mut active_byos_labels: BTreeMap<String, String> = BTreeMap::new();
    let mut active_settings_keys: std::collections::HashSet<String> =
        std::collections::HashSet::new();
    let mut disabled_providers: std::collections::HashSet<String> =
        std::collections::HashSet::new();
    let now_ms = Utc::now().timestamp_millis();

    if let Ok(conn) = state.registry.pool().connection() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT provider_id, endpoint_url, model_id, credential_ref, status
             FROM agent_settings
             WHERE tenant_id = ?1",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            }) {
                for row in rows.flatten() {
                    let (pid, ep, model, cred_ref, status) = row;
                    let storage_key = credential_storage_key(&pid);
                    let canon = canonical_provider_id(&storage_key);
                    if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
                        continue;
                    }
                    let is_inactive = matches!(
                        status.trim().to_ascii_lowercase().as_str(),
                        "inactive" | "disabled"
                    );
                    if is_inactive {
                        disabled_providers.insert(storage_key);
                        continue;
                    }
                    let runtime_key = if storage_key == "gemini_decision_1" {
                        "gemini_decision_1".to_string()
                    } else {
                        canon.clone()
                    };
                    let ep_opt = (!ep.trim().is_empty()).then(|| ep.trim().to_string());
                    let model_opt = (!model.trim().is_empty()).then(|| model.trim().to_string());
                    if !cred_ref.trim().is_empty() || (canon == "byos" && ep_opt.is_some()) {
                        configured_names.push(runtime_key.clone());
                        active_settings_keys.insert(storage_key.clone());
                    }
                    endpoints.insert(storage_key, (ep_opt.clone(), model_opt.clone()));
                    endpoints.entry(runtime_key).or_insert((ep_opt, model_opt));
                }
            }
        }

        if let Ok(mut stmt) = conn.prepare(
            "SELECT provider_id, account_label, cooldown_until, last_error_code
             FROM byos_accounts
             WHERE tenant_id = ?1 AND is_active = 1",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            }) {
                for row in rows.flatten() {
                    let (pid, label, cooldown_until, last_err) = row;
                    let storage_key = credential_storage_key(&pid);
                    active_byos_labels.insert(storage_key.clone(), label);
                    if let Some(until_ms) = cooldown_until.filter(|u| *u > now_ms) {
                        gateway_cooldowns().hydrate_if_absent_or_later(
                            tenant_id,
                            &storage_key,
                            until_ms,
                            1,
                            last_err,
                        );
                    }
                }
            }
        }
    }

    let mut dedup_creds: BTreeMap<String, ByokCredential> = BTreeMap::new();
    let scoped_prefix = format!("tenant::{}::", tenant_id.trim());

    let resolve_vault_entry_key = |raw_provider: &str| -> Option<(String, String, bool)> {
        let storage_key = credential_storage_key(raw_provider);
        let runtime_key = if storage_key == "gemini_decision_1" {
            "gemini_decision_1".to_string()
        } else {
            canonical_provider_id(&storage_key)
        };
        if let Some((base, acct)) = raw_provider.split_once("::") {
            let base_key = credential_storage_key(base);
            if let Some(active_lbl) = active_byos_labels.get(&base_key) {
                if active_lbl.eq_ignore_ascii_case(acct.trim()) {
                    return Some((storage_key, runtime_key, true));
                }
                return None;
            }
            if active_settings_keys.contains(&storage_key)
                && !disabled_providers.contains(&storage_key)
            {
                return Some((storage_key, runtime_key, true));
            }
            return None;
        }
        Some((storage_key, runtime_key, false))
    };

    // 1. Load encrypted 0o600 VaultStore secrets (strict allowlist only; zero internal ring/PAT leakage)
    if let Ok(secrets) = store.unseal_secrets(None) {
        for (raw_key, secret_val) in secrets {
            let trimmed_secret = secret_val.trim();
            if trimmed_secret.is_empty() {
                continue;
            }
            let provider_opt = if let Some(rest) = raw_key.strip_prefix(&scoped_prefix) {
                Some(rest.to_string())
            } else if tenant_id.trim() == "local-default" && !raw_key.starts_with("tenant::") {
                Some(raw_key.clone())
            } else {
                None
            };
            let Some(raw_provider) = provider_opt else {
                continue;
            };
            let Some((storage_key, runtime_key, is_active_account_specific)) =
                resolve_vault_entry_key(&raw_provider)
            else {
                continue;
            };
            let canon = canonical_provider_id(&runtime_key);
            if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
                continue;
            }
            if disabled_providers.contains(&storage_key) {
                continue;
            }
            let (ep_opt, model_opt) = endpoints
                .get(&storage_key)
                .or_else(|| endpoints.get(&runtime_key))
                .cloned()
                .unwrap_or((None, None));
            configured_names.push(runtime_key.clone());
            if is_active_account_specific || !dedup_creds.contains_key(&runtime_key) {
                dedup_creds.insert(
                    runtime_key.clone(),
                    ByokCredential {
                        provider_id: runtime_key,
                        api_key: Zeroizing::new(trimmed_secret.to_string()),
                        endpoint_url: ep_opt,
                        model_id: model_opt,
                    },
                );
            }
        }
    }

    // 2. Merge RAM-only vault secrets (`ram_only` vault mode) with same strict allowlist & key isolation
    for (raw_provider, secret_val) in state.ram_vault.list_tenant_secrets(tenant_id) {
        let trimmed_secret = secret_val.trim();
        if trimmed_secret.is_empty() {
            continue;
        }
        let Some((storage_key, runtime_key, is_active_account_specific)) =
            resolve_vault_entry_key(&raw_provider)
        else {
            continue;
        };
        let canon = canonical_provider_id(&runtime_key);
        if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
            continue;
        }
        if disabled_providers.contains(&storage_key) {
            continue;
        }
        let (ep_opt, model_opt) = endpoints
            .get(&storage_key)
            .or_else(|| endpoints.get(&runtime_key))
            .cloned()
            .unwrap_or((None, None));
        configured_names.push(runtime_key.clone());
        if is_active_account_specific || !dedup_creds.contains_key(&runtime_key) {
            dedup_creds.insert(
                runtime_key.clone(),
                ByokCredential {
                    provider_id: runtime_key,
                    api_key: Zeroizing::new(trimmed_secret.to_string()),
                    endpoint_url: ep_opt,
                    model_id: model_opt,
                },
            );
        }
    }

    // 3. Include BYOS custom gateway when configured with explicit endpointUrl (even without bearer token)
    if !disabled_providers.contains("byos") {
        if let Some((Some(ep), model_opt)) = endpoints.get("byos") {
            dedup_creds
                .entry("byos".to_string())
                .or_insert_with(|| ByokCredential {
                    provider_id: "byos".to_string(),
                    api_key: Zeroizing::new(String::new()),
                    endpoint_url: Some(ep.clone()),
                    model_id: model_opt.clone(),
                });
        }
    }

    configured_names.sort();
    configured_names.dedup();
    (dedup_creds.into_values().collect(), configured_names)
}

/// Extracts `conversation_id` from `agy --output-format stream-json` `{"event":"init","conversation_id":"..."}` NDJSON line.
pub(crate) fn extract_agy_conversation_id(raw_stdout: &str) -> Option<String> {
    for line in raw_stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        if val.get("event").and_then(|v| v.as_str()) == Some("init") {
            if let Some(cid) = val
                .get("conversation_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| {
                    !s.is_empty()
                        && s.len() <= 128
                        && s.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
                        && s.bytes().all(|byte| {
                            byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
                        })
                })
            {
                return Some(cid.to_string());
            }
        }
    }
    None
}

/// Builds a structured HTTP 504 (`EXECUTION_TIMEOUT`) JSON error when `agy` times out
/// before producing a valid assistant response, preventing raw NDJSON leaks.
pub(crate) fn build_agy_timeout_error_response(
    chosen_adapter: &str,
    duration_ms: u64,
    pgid_reaped: bool,
    conversation_id: Option<&str>,
    skill_trace: Option<&SkillTraceSummary>,
    request_id: String,
) -> Response {
    error_response(
        StatusCode::GATEWAY_TIMEOUT,
        "EXECUTION_TIMEOUT",
        &format!(
            "BYOS CLI adapter '{chosen_adapter}' timed out after {duration_ms}ms before producing an assistant response"
        ),
        Some("timeoutMs".to_string()),
        Some(serde_json::json!({
            "reason": "BYOS_CLI_TIMEOUT",
            "adapterId": chosen_adapter,
            "durationMs": duration_ms,
            "pgidReaped": pgid_reaped,
            "timedOut": true,
            "conversationId": conversation_id,
            "skillTrace": skill_trace,
        })),
        request_id,
    )
}

/// Extracts native host tool names / rules that `agy` auto-denied in headless mode
/// from `result.denied_actions` and `step_update` `TOOL_ERROR` permission failures.
pub(crate) fn extract_agy_denied_tools(raw_stdout: &str) -> Vec<String> {
    let mut denied: Vec<String> = Vec::new();
    let mut push_unique = |label: String| {
        let trimmed = label.trim();
        if !trimmed.is_empty() && !denied.iter().any(|existing| existing == trimmed) {
            denied.push(trimmed.to_string());
        }
    };
    for line in raw_stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        match val.get("event").and_then(|v| v.as_str()) {
            Some("result") => {
                if let Some(arr) = val
                    .get("result")
                    .and_then(|r| r.get("denied_actions"))
                    .and_then(|v| v.as_array())
                {
                    for item in arr {
                        let label = item
                            .get("display_name")
                            .or_else(|| item.get("action"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if !label.trim().is_empty() {
                            push_unique(label.to_string());
                        }
                    }
                }
            }
            Some("step_update") => {
                if let Some(su) = val.get("step_update") {
                    let is_err = su
                        .get("state")
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| s.eq_ignore_ascii_case("ERROR"));
                    let err_msg = su
                        .get("tool_info")
                        .and_then(|ti| ti.get("error"))
                        .and_then(|e| e.get("message"))
                        .and_then(|m| m.as_str())
                        .unwrap_or("");
                    let lower_err = err_msg.to_ascii_lowercase();
                    if is_err
                        && (lower_err.contains("permission check failed")
                            || lower_err.contains("denied permission"))
                    {
                        if let Some(tname) = su.get("tool_name").and_then(|v| v.as_str()) {
                            push_unique(tname.to_string());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    denied
}

/// Extracts assistant response text (and detects ERROR status) from `agy --output-format stream-json` NDJSON lines.
pub(crate) fn parse_agy_stream_json_output(raw_stdout: &str) -> (Option<String>, Option<String>) {
    let mut final_response: Option<String> = None;
    let mut error_msg: Option<String> = None;
    let mut deltas = String::new();
    for line in raw_stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        match val.get("event").and_then(|v| v.as_str()) {
            Some("step_update") => {
                if let Some(su) = val.get("step_update") {
                    if let Some(delta) = su
                        .get("text_delta")
                        .or_else(|| su.get("text"))
                        .or_else(|| su.get("content"))
                        .and_then(|v| v.as_str())
                    {
                        deltas.push_str(delta);
                    }
                }
            }
            Some("result") => {
                if let Some(res) = val.get("result") {
                    let status = res.get("status").and_then(|v| v.as_str()).unwrap_or("");
                    if status.eq_ignore_ascii_case("ERROR") {
                        error_msg = res
                            .get("error")
                            .and_then(|v| v.as_str())
                            .map(str::to_string);
                    }
                    if let Some(resp) = res
                        .get("response")
                        .or_else(|| res.get("text"))
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        final_response = Some(resp.to_string());
                    }
                }
            }
            _ => {
                if final_response.is_none() {
                    if let Some(resp) = val
                        .get("response")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        final_response = Some(resp.to_string());
                    }
                }
            }
        }
    }
    if final_response.is_none() && !deltas.trim().is_empty() {
        final_response = Some(deltas);
    }
    (final_response, error_msg)
}

/// Authoritative token/cache usage parsed from `agy --output-format stream-json` NDJSON lines.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AgyStreamUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_creation_tokens: i64,
}

fn parse_agy_usage_object(val: &serde_json::Value) -> Option<AgyStreamUsage> {
    let obj = val.as_object()?;
    let non_neg = |k: &str| obj.get(k).and_then(|v| v.as_i64()).map(|n| n.max(0));
    let input_opt = non_neg("input_tokens").or_else(|| non_neg("inputTokens"));
    let output_opt = non_neg("output_tokens").or_else(|| non_neg("outputTokens"));
    if input_opt.is_none() && output_opt.is_none() {
        return None;
    }
    let cache_read = non_neg("cache_read_tokens")
        .or_else(|| non_neg("cache_read_input_tokens"))
        .or_else(|| non_neg("cached_input_tokens"))
        .or_else(|| non_neg("cacheReadTokens"))
        .unwrap_or(0);
    let cache_create = non_neg("cache_creation_tokens")
        .or_else(|| non_neg("cache_creation_input_tokens"))
        .or_else(|| non_neg("cacheCreationTokens"))
        .unwrap_or(0);
    Some(AgyStreamUsage {
        input_tokens: input_opt.unwrap_or(0),
        output_tokens: output_opt.unwrap_or(0),
        cache_read_tokens: cache_read,
        cache_creation_tokens: cache_create,
    })
}

/// Extracts real provider usage from `agy --output-format stream-json` NDJSON.
/// Prefers `result.usage`; falls back to summing `step_update.usage`; returns `None` on ERROR or missing usage.
pub(crate) fn extract_agy_stream_json_usage(raw_stdout: &str) -> Option<AgyStreamUsage> {
    let mut result_usage: Option<AgyStreamUsage> = None;
    let mut step_sum = AgyStreamUsage {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
    };
    let mut saw_step_usage = false;
    let mut saw_error = false;
    for line in raw_stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        match val.get("event").and_then(|v| v.as_str()) {
            Some("result") => {
                if let Some(res) = val.get("result") {
                    let status = res.get("status").and_then(|v| v.as_str()).unwrap_or("");
                    if status.eq_ignore_ascii_case("ERROR") {
                        saw_error = true;
                    } else if let Some(u) = res.get("usage").and_then(parse_agy_usage_object) {
                        result_usage = Some(u);
                    }
                }
            }
            Some("step_update") => {
                if let Some(su) = val.get("step_update") {
                    let state = su.get("state").and_then(|v| v.as_str()).unwrap_or("");
                    if !state.eq_ignore_ascii_case("ERROR") {
                        if let Some(u) = su.get("usage").and_then(parse_agy_usage_object) {
                            saw_step_usage = true;
                            step_sum.input_tokens =
                                step_sum.input_tokens.saturating_add(u.input_tokens);
                            step_sum.output_tokens =
                                step_sum.output_tokens.saturating_add(u.output_tokens);
                            step_sum.cache_read_tokens = step_sum
                                .cache_read_tokens
                                .saturating_add(u.cache_read_tokens);
                            step_sum.cache_creation_tokens = step_sum
                                .cache_creation_tokens
                                .saturating_add(u.cache_creation_tokens);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    if saw_error {
        return None;
    }
    if result_usage.is_some() {
        result_usage
    } else if saw_step_usage {
        Some(step_sum)
    } else {
        None
    }
}

/// Extracts the first full HTML5 prototype from an LLM response (fenced ```html or raw <!DOCTYPE html>)
/// and runs mandatory AppPreview sanitization + deterministic WCAG AA/Responsive QC Verifier.
fn extract_and_verify_preview_html(
    raw: &str,
    step_num: u8,
) -> (Option<String>, Option<ReactTraceStep>) {
    let t0 = std::time::Instant::now();
    let lower = raw.to_ascii_lowercase();
    let candidate_html = if let Some(idx) = lower.find("```html") {
        let after = &raw[idx + "```html".len()..];
        let body = after.find('\n').map(|n| &after[n + 1..]).unwrap_or(after);
        body.find("```").map(|e| body[..e].trim().to_string())
    } else if let Some(doc_idx) = lower.find("<!doctype html") {
        let rest = &raw[doc_idx..];
        let rest_lower = rest.to_ascii_lowercase();
        rest_lower
            .find("</html>")
            .map(|e| rest[..e + "</html>".len()].to_string())
    } else {
        None
    };

    let Some(html_raw) = candidate_html else {
        return (None, None);
    };
    if html_raw.len() < 80 {
        return (None, None);
    }

    match super::design_tournament::sanitize_llm_tournament_html(&html_raw) {
        Ok(clean) => {
            let audit = super::design_tournament::audit_variant_html_qc(&clean, 1, false);
            let step = ReactTraceStep {
                step: step_num,
                phase: "verify".to_string(),
                tool_name: Some("audit_html_qc".to_string()),
                summary: format!(
                    "Preview HTML verified ({} bytes): QC {}/100 · WCAG AA {} ({:.1}:1) · Responsive {}",
                    clean.len(),
                    audit.score,
                    if audit.contrast_passed { "PASS" } else { "WARN" },
                    audit.min_contrast_ratio,
                    if audit.responsive_passed { "PASS" } else { "WARN" },
                ),
                duration_ms: t0.elapsed().as_millis() as u64,
            };
            (Some(clean), Some(step))
        }
        Err(err) => {
            let step = ReactTraceStep {
                step: step_num,
                phase: "verify".to_string(),
                tool_name: Some("audit_html_qc".to_string()),
                summary: format!("Preview HTML skipped by AppPreview sanitizer: {err}"),
                duration_ms: t0.elapsed().as_millis() as u64,
            };
            (None, Some(step))
        }
    }
}

fn truncate_spec_excerpt_cleanly(text: &str, max_chars: usize) -> String {
    let Some((byte_end, _)) = text.char_indices().nth(max_chars) else {
        return text.to_string();
    };
    let prefix = &text[..byte_end];
    if let Some(nl) = prefix.rfind('\n') {
        if nl >= byte_end / 2 {
            return prefix[..nl].trim_end().to_string();
        }
    }
    prefix.to_string()
}

fn resolve_bot_observation_session_scope(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    requested_session_id: Option<&str>,
) -> String {
    let raw_sid = requested_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    if raw_sid.is_empty() {
        return String::new();
    }
    let has_scoped: bool = conn
        .query_row(
            "SELECT 1 FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 LIMIT 1",
            params![tenant_id, project_id, raw_sid],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if has_scoped {
        return raw_sid.to_string();
    }
    let has_unowned: bool = conn
        .query_row(
            "SELECT 1 FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = '' LIMIT 1",
            params![tenant_id, project_id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !has_unowned {
        return raw_sid.to_string();
    }
    let session_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM chat_sessions WHERE tenant_id = ?1 AND project_id = ?2",
            params![tenant_id, project_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let sid_exists: bool = conn
        .query_row(
            "SELECT 1 FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3 LIMIT 1",
            params![raw_sid, tenant_id, project_id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if session_count <= 1 || !sid_exists {
        String::new()
    } else {
        raw_sid.to_string()
    }
}

/// Reads Tier-1 hidden specs, Tier-2 deliverable capsule specs (`CRAFT_AND_INTERACTION.md`,
/// `BLUEPRINT.md`, `DATA_CONTRACT.md`), unified promoted patterns (`project_pattern_entries` +
/// `project_ux_patterns`), and 2D DAG node titles from SQLite with phase-aware char budgets.
fn observe_project_state_and_specs(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    capsule_id: Option<&str>,
    session_id: Option<&str>,
    phase: &str,
) -> (String, ReactTraceStep) {
    let t0 = std::time::Instant::now();
    let Ok(conn) = state.registry.pool().connection() else {
        return (
            String::new(),
            ReactTraceStep {
                step: 1,
                phase: "observation".to_string(),
                tool_name: Some("get_app_state+read_hidden_specs".to_string()),
                summary: "SQLite connection unavailable; skipped project state preload".to_string(),
                duration_ms: t0.elapsed().as_millis() as u64,
            },
        );
    };

    let compact_phase = matches!(phase, "heal" | "css_fix");
    let tier1_cap = if compact_phase { 1200 } else { 3200 };
    let mut specs_summary = Vec::new();
    let mut loaded_keys = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT spec_key, content_markdown FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2
         AND spec_key IN ('01_PRODUCT_BRIEF', '02_BRAND_IDENTITY', '04_DESIGN_TOKENS', '07_COMPONENT_REGISTRY')
         ORDER BY spec_key ASC",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for row in rows.flatten() {
                if compact_phase
                    && !matches!(row.0.as_str(), "02_BRAND_IDENTITY" | "04_DESIGN_TOKENS")
                {
                    continue;
                }
                let trimmed = row.1.trim();
                if !trimmed.is_empty() {
                    loaded_keys.push(row.0.clone());
                    let excerpt = truncate_spec_excerpt_cleanly(trimmed, tier1_cap);
                    specs_summary.push(format!("[HIDDEN_SPEC: {}]\n{}", row.0, excerpt));
                }
            }
        }
    }

    // Load Tier-2 Per-Deliverable Capsule Specs (`CRAFT_AND_INTERACTION.md`, `BLUEPRINT.md`, `DATA_CONTRACT.md`)
    let target_capsule_id: Option<String> = capsule_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|cid| {
            conn.query_row(
                "SELECT id FROM deliverable_capsules
                 WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3
                 LIMIT 1",
                params![cid, tenant_id, project_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
        })
        .or_else(|| {
            if capsule_id.is_some_and(|s| !s.trim().is_empty()) {
                return None;
            }
            let mut stmt = conn
                .prepare(
                    "SELECT id FROM deliverable_capsules
                     WHERE tenant_id = ?1 AND project_id = ?2
                     LIMIT 2",
                )
                .ok()?;
            let ids: Vec<String> = stmt
                .query_map(params![tenant_id, project_id], |r| r.get::<_, String>(0))
                .ok()?
                .flatten()
                .collect();
            (ids.len() == 1).then(|| ids.into_iter().next()).flatten()
        });
    if let Some(ref cap_id) = target_capsule_id {
        let tier2_cap = if compact_phase { 900 } else { 2400 };
        if let Ok(mut stmt) = conn.prepare(
            "SELECT spec_key, content_markdown FROM deliverable_spec_documents
             WHERE tenant_id = ?1 AND capsule_id = ?2 AND project_id = ?3
             AND spec_key IN ('CRAFT_AND_INTERACTION.md', 'BLUEPRINT.md', 'DATA_CONTRACT.md')
             ORDER BY spec_key ASC",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, cap_id, project_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for row in rows.flatten() {
                    let trimmed = row.1.trim();
                    if !trimmed.is_empty() {
                        loaded_keys.push(format!("T2:{}", row.0));
                        let excerpt = truncate_spec_excerpt_cleanly(trimmed, tier2_cap);
                        specs_summary.push(format!("[DELIVERABLE_SPEC: {}]\n{}", row.0, excerpt));
                    }
                }
            }
        }
    }

    let mut seen_pattern_slugs = std::collections::HashSet::new();
    let mut promoted_lines = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT pattern_slug, title, kind_category, applies_to_json, spec_excerpt
         FROM project_pattern_entries
         WHERE tenant_id = ?1 AND project_id = ?2 AND enforcement = 'promoted'
         ORDER BY updated_at DESC LIMIT 20",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        }) {
            for (slug, title, kind_cat, applies_json, excerpt) in rows.flatten() {
                seen_pattern_slugs.insert(slug.clone());
                let compact_excerpt: String = excerpt
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(180)
                    .collect();
                promoted_lines.push(format!(
                    "- pattern_slug=`{slug}` | title=\"{title}\" | category={kind_cat} | applies_to={applies_json} | rule={compact_excerpt}"
                ));
            }
        }
    }
    // Also read active MCP/Cognitive Studio UX patterns from `project_ux_patterns` to prevent split-brain
    if let Ok(Some((patterns_json, selected_nav))) = conn
        .query_row(
            "SELECT patterns_json, selected_navigation
             FROM project_ux_patterns
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id, project_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
    {
        if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&patterns_json) {
            for pat in arr.into_iter().take(12) {
                let pid = pat
                    .get("id")
                    .or_else(|| pat.get("patternId"))
                    .or_else(|| pat.get("slug"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("ux-pattern")
                    .to_string();
                if !seen_pattern_slugs.insert(pid.clone()) {
                    continue;
                }
                let cat = pat
                    .get("category")
                    .and_then(|v| v.as_str())
                    .unwrap_or("general");
                let compact: String = pat
                    .to_string()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(140)
                    .collect();
                promoted_lines.push(format!(
                    "- pattern_slug=`{pid}` | category={cat} | nav={selected_nav} | source=ux_pattern | spec={compact}"
                ));
            }
        }
    }

    let effective_dag_sid =
        resolve_bot_observation_session_scope(&conn, tenant_id, project_id, session_id);
    let mut dag_nodes: Vec<(String, String, String, String, String, String, String)> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT f.id, f.screen_key, f.title, f.portal_id, f.node_type, f.route_path, COALESCE(fg.portal_key, 'default')
         FROM flow_nodes f
         JOIN projects p ON p.id = f.project_id
         LEFT JOIN flow_graphs fg ON fg.id = f.graph_id
         WHERE f.project_id = ?1 AND p.tenant_id = ?2 AND COALESCE(fg.session_id, '') = ?3
         ORDER BY COALESCE(fg.portal_key, 'default') ASC, f.rowid ASC LIMIT 128",
    ) {
        if let Ok(rows) = stmt.query_map(params![project_id, tenant_id, effective_dag_sid], |r| {
            Ok((
                r.get::<_, String>(0).unwrap_or_default(),
                r.get::<_, String>(1).unwrap_or_default(),
                r.get::<_, String>(2).unwrap_or_default(),
                r.get::<_, String>(3).unwrap_or_default(),
                r.get::<_, String>(4).unwrap_or_default(),
                r.get::<_, String>(5).unwrap_or_default(),
                r.get::<_, String>(6).unwrap_or_default(),
            ))
        }) {
            for (nid, skey, title, group, ntype, route, portal_key) in rows.flatten() {
                if !skey.trim().is_empty() {
                    dag_nodes.push((nid, skey, title, group, ntype, route, portal_key));
                }
            }
        }
    }

    let mut outgoing_by_id: std::collections::HashMap<String, Vec<String>> =
        std::collections::HashMap::new();
    if !dag_nodes.is_empty() {
        if let Ok(mut estmt) = conn.prepare(
            "SELECT fe.source_node_id, dst.screen_key
             FROM flow_edges fe
             JOIN flow_nodes dst ON dst.id = fe.target_node_id AND dst.tenant_id = fe.tenant_id
             LEFT JOIN flow_graphs fg ON fg.id = fe.graph_id
             WHERE fe.project_id = ?1 AND fe.tenant_id = ?2 AND COALESCE(fg.session_id, '') = ?3
             ORDER BY fe.rowid ASC LIMIT 512",
        ) {
            if let Ok(rows) =
                estmt.query_map(params![project_id, tenant_id, effective_dag_sid], |r| {
                    Ok((
                        r.get::<_, String>(0).unwrap_or_default(),
                        r.get::<_, String>(1).unwrap_or_default(),
                    ))
                })
            {
                for (src_id, dst_key) in rows.flatten() {
                    if !dst_key.trim().is_empty() {
                        let list = outgoing_by_id.entry(src_id).or_default();
                        if !list.contains(&dst_key) {
                            list.push(dst_key);
                        }
                    }
                }
            }
        }
    }

    let mut node_lines: Vec<String> = Vec::with_capacity(dag_nodes.len());
    for (nid, skey, title, group, ntype, route, portal_key) in &dag_nodes {
        let outs = outgoing_by_id
            .get(nid)
            .map(|v| v.join(", "))
            .unwrap_or_default();
        node_lines.push(format!(
            "  - [portal={portal_key}] screenKey=`{skey}` (\"{title}\", type={ntype}, group={group}, route={route}) -> outgoing=[{outs}]"
        ));
    }

    let mut obs_block = String::new();
    if !specs_summary.is_empty() || !node_lines.is_empty() || !promoted_lines.is_empty() {
        obs_block.push_str("\n\n[LIVE_PROJECT_OBSERVATION]\n");
        if !node_lines.is_empty() {
            obs_block.push_str(&format!(
                "Active 2D DAG Screens ({}):\n{}\n",
                node_lines.len(),
                node_lines.join("\n")
            ));
        }
        if !specs_summary.is_empty() {
            obs_block.push_str(&specs_summary.join("\n\n"));
            obs_block.push('\n');
        }
        if !promoted_lines.is_empty() {
            obs_block.push_str("\n[PROMOTED_PATTERNS_MANDATORY]\n");
            obs_block.push_str(
                "For any deliverable matching `applies_to` (or `all`), you MUST implement the pattern and include `data-pattern-id=\"<pattern_slug>\"` on its container element so R33 pattern compliance verifies it:\n",
            );
            obs_block.push_str(&promoted_lines.join("\n"));
            obs_block.push('\n');
        }
    }

    let summary = format!(
        "Loaded {} specs ({}), {} unified promoted patterns, and {} DAG screens from SQLite",
        loaded_keys.len(),
        if loaded_keys.is_empty() {
            "none".to_string()
        } else {
            loaded_keys.join(", ")
        },
        promoted_lines.len(),
        node_lines.len()
    );
    (
        obs_block,
        ReactTraceStep {
            step: 1,
            phase: "observation".to_string(),
            tool_name: Some("get_app_state+read_hidden_specs".to_string()),
            summary,
            duration_ms: t0.elapsed().as_millis() as u64,
        },
    )
}

fn should_disable_react_tools(tool_mode: Option<&str>, prompt: &str) -> bool {
    if tool_mode
        .map(str::trim)
        .is_some_and(|m| m.eq_ignore_ascii_case("none"))
    {
        return true;
    }
    let low = prompt.to_ascii_lowercase();
    low.contains("no tool calls")
        || low.contains("do not call tools")
        || low.contains("without calling tools")
}

#[derive(Debug, Clone, Default)]
struct HydratedCasAttachments {
    media_parts: Vec<VisionMediaPart>,
    cas_media_refs: Vec<serde_json::Value>,
    inline_notes: Vec<String>,
    non_vision_warning: Option<String>,
    block_local_only: bool,
}

fn model_supports_vision(provider: Option<&str>, model: Option<&str>) -> bool {
    let p = provider.map(canonical_provider_id).unwrap_or_default();
    let m = model
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    match p.as_str() {
        "gemini" => !m.contains("text-only"),
        "claude" => {
            m.is_empty()
                || m.contains("claude-3")
                || m.contains("claude-4")
                || m.contains("claude-sonnet-4")
                || m.contains("claude-opus-4")
                || m.contains("claude-haiku-4")
        }
        "openai" => {
            m.contains("gpt-4o")
                || m.contains("gpt-4.1")
                || m.contains("gpt-4.5")
                || m.contains("gpt-5")
                || m.starts_with("o1")
                || m.starts_with("o3")
                || m.starts_with("o4")
        }
        "openrouter" => {
            m.contains("claude-3")
                || m.contains("claude-4")
                || m.contains("claude-sonnet-4")
                || m.contains("claude-opus-4")
                || m.contains("gemini")
                || m.contains("gpt-4o")
                || m.contains("gpt-4.1")
                || m.contains("gpt-5")
                || m.contains("vision")
                || m.contains("-vl")
        }
        "deepseek" => m.contains("deepseek-vl"),
        _ => {
            m.contains("vision")
                || m.contains("-vl")
                || m.contains("llava")
                || m.contains("gemma-3")
        }
    }
}

/// Wraps CAS text attachment bodies inside an IDPI `<untrusted_data label="uploaded_doc" nonce="...">`
/// delimiter before injecting into Zone 2 context.
pub fn format_cas_attached_file_note(
    filename: &str,
    mime_type: &str,
    text_body: &str,
    turn_nonce: &str,
) -> String {
    let wrapped =
        spec_registry::skill_router::wrap_untrusted_data("uploaded_doc", text_body, turn_nonce);
    format!("[ATTACHED_FILE: {filename} ({mime_type})]\n{wrapped}")
}

/// Resolves `persistHistory` for `/api/v1/bot-fleet/execute`: defaults to `true` for normal
/// conversational sessions and `false` only for `"stateless"` probes, while honoring explicit overrides.
pub fn resolve_default_persist_history(
    persist_history_opt: Option<bool>,
    session_id: &str,
) -> bool {
    persist_history_opt.unwrap_or(!session_id.eq_ignore_ascii_case("stateless"))
}

/// Clips and wraps a ReAct tool output inside an IDPI `<untrusted_data label="react_tool_output" nonce="...">`
/// delimiter so tool observations cannot inject instructions into BYOS or BYOK loops.
pub fn format_react_tool_observation_content(tool_out: &str, turn_nonce: &str) -> String {
    let clipped: String = tool_out.chars().take(4000).collect();
    spec_registry::skill_router::wrap_untrusted_data("react_tool_output", &clipped, turn_nonce)
}

#[allow(clippy::too_many_arguments)]
fn hydrate_cas_attachments_for_session(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    attachment_ids: &[String],
    supports_vision: bool,
    local_only_locked: bool,
    turn_nonce: &str,
) -> HydratedCasAttachments {
    let mut out = HydratedCasAttachments::default();
    if attachment_ids.is_empty() {
        return out;
    }
    let Ok(conn) = state.registry.pool().connection() else {
        return out;
    };
    let is_local_only = local_only_locked
        || conn
            .query_row(
                "SELECT decision_mode FROM decision_engine_prefs WHERE tenant_id = ?1 AND project_id = ?2 LIMIT 1",
                params![tenant_id, project_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .is_some_and(|m| m.eq_ignore_ascii_case("local_only"));

    let ws_root = state.registry.pool().workspace_root();
    let canonical_cas_dir = ws_root.join(".cowok-design/cas");
    let mut seen = std::collections::HashSet::new();
    let mut skipped_image_names: Vec<String> = Vec::new();

    for raw_id in attachment_ids.iter().take(8) {
        let aid = raw_id.trim();
        if aid.is_empty() || !seen.insert(aid.to_string()) {
            continue;
        }
        let row: Option<(String, String, String, String, String)> = conn
            .query_row(
                "SELECT ca.filename, cb.sha256, cb.mime_type, cb.file_ext, cb.storage_relpath
                 FROM cas_attachments ca
                 INNER JOIN cas_blobs cb ON cb.sha256 = ca.blob_sha256
                 WHERE ca.id = ?1 AND ca.tenant_id = ?2 AND ca.session_id = ?3",
                params![aid, tenant_id, session_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .ok()
            .flatten();
        let Some((filename, blob_sha, mime_type, file_ext, relpath)) = row else {
            continue;
        };

        out.cas_media_refs.push(serde_json::json!({
            "attachmentId": aid,
            "blobSha256": blob_sha,
            "filename": filename,
            "mimeType": mime_type,
        }));

        let rel = std::path::Path::new(&relpath);
        if rel.is_absolute()
            || rel.components().any(|c| {
                matches!(
                    c,
                    std::path::Component::ParentDir
                        | std::path::Component::RootDir
                        | std::path::Component::Prefix(_)
                )
            })
        {
            continue;
        }
        let Ok(canon_dir) = std::fs::canonicalize(&canonical_cas_dir) else {
            continue;
        };
        let abs_path = ws_root.join(rel);
        let Ok(lmeta) = std::fs::symlink_metadata(&abs_path) else {
            continue;
        };
        if lmeta.file_type().is_symlink() {
            continue;
        }
        let Ok(canon_file) = std::fs::canonicalize(&abs_path) else {
            continue;
        };
        if !canon_file.starts_with(&canon_dir) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&canon_file) else {
            continue;
        };
        let mime_lower = mime_type.trim().to_ascii_lowercase();
        let ext_lower = file_ext.trim().to_ascii_lowercase();
        let is_image = mime_lower.starts_with("image/")
            || matches!(ext_lower.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif");
        if is_image {
            if bytes.len() > 8 * 1024 * 1024 {
                skipped_image_names.push(filename.clone());
                continue;
            }
            if supports_vision {
                let norm_mime = if mime_lower.starts_with("image/") {
                    mime_lower
                } else if ext_lower == "jpg" {
                    "image/jpeg".to_string()
                } else {
                    format!("image/{ext_lower}")
                };
                out.media_parts.push(VisionMediaPart {
                    mime_type: norm_mime,
                    base64_data: BASE64_STANDARD.encode(&bytes),
                    filename,
                });
            } else {
                skipped_image_names.push(filename.clone());
                out.inline_notes.push(format!(
                    "[IMAGE_CAS_REF: attachmentId={aid}, filename={filename}, mime={mime_type}, sha256={blob_sha}]"
                ));
            }
        } else if matches!(
            ext_lower.as_str(),
            "md" | "txt" | "csv" | "json" | "yaml" | "yml" | "html" | "svg"
        ) || mime_lower.starts_with("text/")
        {
            let text_body = String::from_utf8_lossy(&bytes[..bytes.len().min(32 * 1024)]);
            out.inline_notes.push(format_cas_attached_file_note(
                &filename, &mime_type, &text_body, turn_nonce,
            ));
        }
    }

    if !skipped_image_names.is_empty() {
        let joined = skipped_image_names.join(", ");
        if is_local_only {
            out.block_local_only = true;
            out.non_vision_warning = Some(format!(
                "Local-only / non-vision model cannot inspect attached image(s): {joined}. Switch to a Vision-capable model (Claude, Gemini, GPT-4o/5) or paste a text description."
            ));
        } else {
            out.non_vision_warning = Some(format!(
                "Selected model does not accept native image blocks; attached image(s) [{joined}] referenced via CAS metadata only."
            ));
        }
    }
    out
}

fn compute_tool_error_signature(
    tool_name: &str,
    args: &serde_json::Value,
    tool_out: &str,
) -> Option<String> {
    let trimmed = tool_out.trim();
    if !trimmed.starts_with('{') {
        return None;
    }
    let val = serde_json::from_str::<serde_json::Value>(trimmed).ok()?;
    let err_tag = val.get("code").or_else(|| val.get("error")).and_then(|v| {
        v.as_str()
            .map(str::to_string)
            .or_else(|| (!v.is_null()).then(|| v.to_string()))
    })?;
    let sig_input = format!("{}|{}|{}", tool_name.trim(), args, err_tag);
    Some(format!("{:x}", Sha256::digest(sig_input.as_bytes())))
}

#[allow(clippy::too_many_arguments)]
pub fn persist_session_turns_and_messages(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    execution_id: &str,
    provider_id: Option<&str>,
    model_id: Option<&str>,
    user_prompt: &str,
    assistant_reply: &str,
    cas_media_refs: &[serde_json::Value],
    provider_opaque_blocks: &[serde_json::Value],
    extra_wire_turns: &[WireTurnMessage],
    token_in: i64,
    token_out: i64,
    cache_read_tokens: i64,
    cache_creation_tokens: i64,
    telemetry_source: &str,
) {
    if let Err(err) = persist_session_turns_and_messages_with_thread(
        state,
        tenant_id,
        project_id,
        session_id,
        execution_id,
        provider_id,
        model_id,
        user_prompt,
        assistant_reply,
        cas_media_refs,
        provider_opaque_blocks,
        extra_wire_turns,
        token_in,
        token_out,
        cache_read_tokens,
        cache_creation_tokens,
        telemetry_source,
        None,
    ) {
        eprintln!("[bot-fleet] {err}");
    }
}

#[allow(clippy::too_many_arguments)]
pub fn persist_session_turns_and_messages_with_thread(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    execution_id: &str,
    provider_id: Option<&str>,
    model_id: Option<&str>,
    user_prompt: &str,
    assistant_reply: &str,
    cas_media_refs: &[serde_json::Value],
    provider_opaque_blocks: &[serde_json::Value],
    extra_wire_turns: &[WireTurnMessage],
    token_in: i64,
    token_out: i64,
    cache_read_tokens: i64,
    cache_creation_tokens: i64,
    telemetry_source: &str,
    provider_thread: Option<ProviderThreadSyncInfo>,
) -> Result<(), String> {
    if project_id == "standalone" {
        return Ok(());
    }
    let actor = shared_write_actor_for_pool(state.registry.pool())
        .map_err(|e| format!("failed resolving SqliteWriteActor for session {session_id}: {e}"))?;
    let tid = tenant_id.to_string();
    let pid = project_id.to_string();
    let sid = session_id.to_string();
    let eid = execution_id.to_string();
    let prov = provider_id.map(str::to_string);
    let model = model_id.map(str::to_string);
    let sid_log = sid.clone();
    let u_full = user_prompt.to_string();
    let a_full = assistant_reply.to_string();
    let has_cas_refs = !cas_media_refs.is_empty();
    let refs_json = serde_json::to_string(cas_media_refs).unwrap_or_else(|_| "[]".to_string());
    let opaque_json =
        serde_json::to_string(provider_opaque_blocks).unwrap_or_else(|_| "[]".to_string());
    let extra_turns = extra_wire_turns.to_vec();
    let source = match telemetry_source {
        "provider_actual" | "estimated" => telemetry_source.to_string(),
        _ => "unmeasured_cli".to_string(),
    };
    let now_ms = Utc::now().timestamp_millis();
    match actor.try_enqueue_immediate(move |tx| {
        let active_branch_epoch: Option<i64> = tx
            .query_row(
                "SELECT cs.active_branch_epoch FROM chat_sessions cs
                 JOIN projects p ON p.id = cs.project_id
                 WHERE cs.id = ?1 AND cs.project_id = ?2 AND p.tenant_id = ?3",
                params![sid, pid, tid],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(branch_epoch) = active_branch_epoch {
            let latest_active_turn: Option<(String, String, String, i64)> = tx
                .query_row(
                    "SELECT id, role, content_text, created_at_ms
                     FROM session_turns
                     WHERE session_id = ?1 AND branch_epoch = ?2 AND superseded_at_ms IS NULL
                     ORDER BY seq_no DESC LIMIT 1",
                    params![sid, branch_epoch],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            let skip_dup_user_turn = latest_active_turn.as_ref().is_some_and(
                |(_, role, content, created_at)| {
                    role == "user"
                        && content == &u_full
                        && now_ms.saturating_sub(*created_at) <= 120_000
                },
            );
            let next_turn_seq: i64 = tx.query_row(
                "SELECT COALESCE(MAX(seq_no), 0) + 1 FROM session_turns WHERE session_id = ?1 AND branch_epoch = ?2",
                params![sid, branch_epoch],
                |r| r.get(0),
            )?;
            let mut cur_seq = if skip_dup_user_turn {
                if has_cas_refs {
                    if let Some((ref existing_turn_id, _, _, _)) = latest_active_turn {
                        let _ = tx.execute(
                            "UPDATE session_turns SET cas_media_refs_json = ?1 WHERE id = ?2",
                            params![refs_json, existing_turn_id],
                        );
                    }
                }
                next_turn_seq
            } else {
                let u_idem = format!("{eid}-u");
                tx.execute(
                    "INSERT OR IGNORE INTO session_turns (
                        id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                        idempotency_key, role, provider_id, model_id, content_text,
                        cas_media_refs_json, telemetry_source, created_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'user', ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        Uuid::new_v4().to_string(),
                        tid,
                        pid,
                        sid,
                        next_turn_seq,
                        branch_epoch,
                        u_idem,
                        prov,
                        model,
                        u_full,
                        refs_json,
                        source,
                        now_ms,
                    ],
                )?;
                next_turn_seq + 1
            };
            for (idx, turn) in extra_turns.iter().enumerate() {
                if idx == 0 && turn.role == "user" {
                    continue;
                }
                let t_role = turn.role.as_str();
                if !matches!(t_role, "assistant" | "tool" | "user" | "system") {
                    continue;
                }
                let x_idem = format!("{eid}-x{idx}");
                let tc_json_opt = (!turn.tool_calls.is_empty())
                    .then(|| serde_json::to_string(&turn.tool_calls).ok())
                    .flatten();
                let tr_json_opt = if turn.tool_call_id.is_some() || turn.tool_name.is_some() {
                    Some(
                        serde_json::json!({
                            "toolCallId": turn.tool_call_id,
                            "toolName": turn.tool_name,
                        })
                        .to_string(),
                    )
                } else {
                    None
                };
                let t_opaque_json = serde_json::to_string(&turn.provider_opaque_blocks)
                    .unwrap_or_else(|_| "[]".to_string());
                let t_prov = turn.provider_id.as_deref().or(prov.as_deref());
                let t_model = turn.model_id.as_deref().or(model.as_deref());
                tx.execute(
                    "INSERT OR IGNORE INTO session_turns (
                        id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                        idempotency_key, role, provider_id, model_id, content_text,
                        cas_media_refs_json, provider_opaque_blocks_json,
                        tool_calls_json, tool_results_json, telemetry_source, created_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, '[]', ?12, ?13, ?14, ?15, ?16)",
                    params![
                        Uuid::new_v4().to_string(),
                        tid,
                        pid,
                        sid,
                        cur_seq,
                        branch_epoch,
                        x_idem,
                        t_role,
                        t_prov,
                        t_model,
                        turn.content,
                        t_opaque_json,
                        tc_json_opt,
                        tr_json_opt,
                        source,
                        now_ms + 1,
                    ],
                )?;
                cur_seq += 1;
            }
            let a_idem = format!("{eid}-a");
            let assistant_turn_id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT OR IGNORE INTO session_turns (
                    id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                    idempotency_key, role, provider_id, model_id, content_text,
                    cas_media_refs_json, provider_opaque_blocks_json, token_in, token_out,
                    cache_read_tokens, cache_creation_tokens, telemetry_source, created_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'assistant', ?8, ?9, ?10, '[]', ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params![
                    assistant_turn_id,
                    tid,
                    pid,
                    sid,
                    cur_seq,
                    branch_epoch,
                    a_idem,
                    prov,
                    model,
                    a_full,
                    opaque_json,
                    if source == "provider_actual" {
                        Some(token_in.max(0))
                    } else if source == "estimated" && token_in > 0 {
                        Some(token_in)
                    } else {
                        None
                    },
                    if source == "provider_actual" {
                        Some(token_out.max(0))
                    } else if source == "estimated" && token_out > 0 {
                        Some(token_out)
                    } else {
                        None
                    },
                    (source == "provider_actual").then_some(cache_read_tokens),
                    (source == "provider_actual").then_some(cache_creation_tokens),
                    source,
                    now_ms + 2,
                ],
            )?;
            if let Some(ref pt) = provider_thread {
                if pt.thread_epoch == branch_epoch {
                    let effective_head_id: String = tx
                        .query_row(
                            "SELECT id FROM session_turns WHERE session_id = ?1 AND idempotency_key = ?2",
                            params![sid, a_idem],
                            |r| r.get(0),
                        )
                        .optional()?
                        .unwrap_or(assistant_turn_id);
                    upsert_session_provider_thread_in_tx(
                        tx,
                        &tid,
                        Some(&pid),
                        &sid,
                        &pt.adapter_id,
                        &pt.profile_key,
                        pt.external_thread_id.as_deref(),
                        branch_epoch,
                        Some(&effective_head_id),
                        cur_seq,
                        now_ms + 2,
                    )?;
                } else {
                    eprintln!(
                        "[bot-fleet] skipping stale provider thread promotion for session {sid}: thread_epoch={} != active branch_epoch={branch_epoch}",
                        pt.thread_epoch
                    );
                }
            }

            let latest_chat_msg: Option<(String, String)> = tx
                .query_row(
                    "SELECT role, prose_markdown FROM chat_messages
                     WHERE session_id = ?1
                     ORDER BY COALESCE(seq_no, 0) DESC, created_at DESC LIMIT 1",
                    params![sid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let skip_dup_chat_user = latest_chat_msg
                .is_some_and(|(role, prose)| role == "user" && prose == u_full);
            let next_msg_seq: i64 = tx.query_row(
                "SELECT COALESCE(MAX(seq_no), 0) + 1 FROM chat_messages WHERE session_id = ?1",
                params![sid],
                |r| r.get(0),
            )?;
            let assistant_msg_seq = if skip_dup_chat_user {
                next_msg_seq
            } else {
                tx.execute(
                    "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
                     VALUES (?1, ?2, ?3, 'user', ?4, ?5, ?6)",
                    params![Uuid::new_v4().to_string(), tid, sid, u_full, next_msg_seq, now_ms],
                )?;
                next_msg_seq + 1
            };
            tx.execute(
                "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
                 VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6)",
                params![Uuid::new_v4().to_string(), tid, sid, a_full, assistant_msg_seq, now_ms + 1],
            )?;
        }
        Ok(())
    }) {
        Ok(receipt) => {
            if let Err(err) = receipt.wait() {
                let msg = format!(
                    "failed committing causal session_turns + chat_messages write for session {sid_log}: {err}"
                );
                eprintln!("[bot-fleet] {msg}");
                return Err(msg);
            }
            Ok(())
        }
        Err(err) => {
            let msg = format!(
                "failed enqueuing causal session_turns + chat_messages write for session {sid_log}: {err}"
            );
            eprintln!("[bot-fleet] {msg}");
            Err(msg)
        }
    }
}

struct BotFleetTelemetryParams<'a> {
    tenant_id: &'a str,
    project_id: &'a str,
    session_id: &'a str,
    portal_key: &'a str,
    adapter_kind: &'a str,
    model_family: &'a str,
    prompt_text: &'a str,
    output_text: &'a str,
    skill_trace: Option<&'a SkillTraceSummary>,
    react_trace: &'a [ReactTraceStep],
    cached_tokens: i64,
    provider_input_tokens: i64,
    provider_output_tokens: i64,
    provider_cache_creation_tokens: i64,
    telemetry_source: &'a str,
    stall_breaker_count: i64,
    latency_ms: i64,
    had_drift: bool,
    is_stateless_cli_probe: bool,
}

fn emit_bot_fleet_v39_telemetry(state: &DaemonAppState, p: BotFleetTelemetryParams<'_>) {
    let BotFleetTelemetryParams {
        tenant_id,
        project_id,
        session_id,
        portal_key,
        adapter_kind,
        model_family,
        prompt_text,
        output_text,
        skill_trace,
        react_trace,
        cached_tokens,
        provider_input_tokens,
        provider_output_tokens,
        provider_cache_creation_tokens,
        telemetry_source,
        stall_breaker_count,
        latency_ms,
        had_drift,
        is_stateless_cli_probe,
    } = p;
    let tok_in = if telemetry_source == "provider_actual" && provider_input_tokens > 0 {
        provider_input_tokens
    } else {
        domain::token_budget::count_exact_bpe_tokens(prompt_text) as i64
    };
    let tok_out = if telemetry_source == "provider_actual" && provider_output_tokens > 0 {
        provider_output_tokens
    } else {
        domain::token_budget::count_exact_bpe_tokens(output_text) as i64
    };
    let groping_errors = react_trace
        .iter()
        .filter(|s| {
            s.phase == "observation"
                && (s.summary.contains("unsupported_tool")
                    || s.summary.contains("\"error\"")
                    || s.summary == OBSERVATION_ERROR_SUMMARY)
        })
        .count() as i64;
    let qc_retries = react_trace
        .iter()
        .filter(|s| s.phase == "verify" && s.summary.contains("defect"))
        .count() as i64;

    let mut events = Vec::new();
    if let Some(st) = skill_trace {
        for (idx, sk) in st.activated_skills.iter().enumerate() {
            let (hit_kind, applied) = if groping_errors > 0 {
                ("groping_error", 0)
            } else {
                classify_jit_skill_hit(&sk.skill_id, output_text, false)
            };
            let kind = if sk.skill_id.starts_with("learn:") {
                "lesson"
            } else {
                "skill"
            };
            events.push(HarnessUsageEventInput {
                tenant_id: tenant_id.to_string(),
                project_id: project_id.to_string(),
                session_id: session_id.to_string(),
                stage_name: "BOT_FLEET".to_string(),
                entity_kind: kind.to_string(),
                entity_id: sk.skill_id.clone(),
                visibility_bucket: classify_visibility_bucket(&sk.skill_id).to_string(),
                jit_hit_kind: hit_kind.to_string(),
                applied_to_output: applied,
                tokens_in: if idx == 0 { tok_in } else { 0 },
                tokens_out: if idx == 0 { tok_out } else { 0 },
                cached_tokens: if idx == 0 { cached_tokens } else { 0 },
                latency_ms,
            });
        }
        let skills_empty = st.activated_skills.is_empty();
        for (l_idx, lesson_slug) in st.lessons_loaded.iter().enumerate() {
            let (hit_kind, applied) = classify_jit_skill_hit(lesson_slug, output_text, false);
            let emit_lesson_tok = skills_empty && l_idx == 0;
            events.push(HarnessUsageEventInput {
                tenant_id: tenant_id.to_string(),
                project_id: project_id.to_string(),
                session_id: session_id.to_string(),
                stage_name: "BOT_FLEET".to_string(),
                entity_kind: "lesson".to_string(),
                entity_id: lesson_slug.clone(),
                visibility_bucket: classify_visibility_bucket(lesson_slug).to_string(),
                jit_hit_kind: hit_kind.to_string(),
                applied_to_output: applied,
                tokens_in: if emit_lesson_tok { tok_in } else { 0 },
                tokens_out: if emit_lesson_tok { tok_out } else { 0 },
                cached_tokens: if emit_lesson_tok { cached_tokens } else { 0 },
                latency_ms,
            });
        }
    }
    if events.is_empty() {
        events.push(HarnessUsageEventInput {
            tenant_id: tenant_id.to_string(),
            project_id: project_id.to_string(),
            session_id: session_id.to_string(),
            stage_name: "BOT_FLEET".to_string(),
            entity_kind: "tool".to_string(),
            entity_id: adapter_kind.to_string(),
            visibility_bucket: "official_catalog".to_string(),
            jit_hit_kind: if groping_errors > 0 {
                "groping_error"
            } else if had_drift {
                "re_requested"
            } else {
                "first_try_hit"
            }
            .to_string(),
            applied_to_output: i64::from(!had_drift && output_text.trim().len() >= 16),
            tokens_in: tok_in,
            tokens_out: tok_out,
            cached_tokens,
            latency_ms,
        });
    }
    record_context_assembly_telemetry_with_portal_nonblocking(
        state.registry.pool(),
        tenant_id,
        project_id,
        portal_key,
        prompt_text,
        skill_trace,
        latency_ms,
    );
    let cache_bp = if !is_stateless_cli_probe && telemetry_source == "provider_actual" && tok_in > 0
    {
        ((cached_tokens.saturating_mul(10_000)) / tok_in).clamp(0, 10_000)
    } else {
        0
    };
    record_harness_usage_events_v2_nonblocking(
        state.registry.pool(),
        events,
        Some(HarnessSessionDiagDelta {
            session_id: session_id.to_string(),
            tenant_id: tenant_id.to_string(),
            project_id: project_id.to_string(),
            adapter_kind: adapter_kind.to_string(),
            model_family: model_family.to_string(),
            decision_tier_used: "TWO_BREAKPOINT_JIT".to_string(),
            delta_turns: 1,
            delta_drift_turns: i64::from(had_drift),
            delta_drift_steps: groping_errors + qc_retries,
            delta_groping_count: groping_errors,
            delta_user_correction_turns: 0,
            delta_qc_retry_count: qc_retries,
            cache_hit_ratio_bp: cache_bp,
            is_stateless_cli_probe,
        }),
        Some(HarnessSessionDiagV2Extra {
            telemetry_schema_version: 2,
            telemetry_source: telemetry_source.to_string(),
            delta_provider_input_tokens: provider_input_tokens.max(0),
            delta_provider_output_tokens: provider_output_tokens.max(0),
            delta_provider_cache_read_tokens: cached_tokens.max(0),
            delta_provider_cache_creation_tokens: provider_cache_creation_tokens.max(0),
            delta_stall_breaker_count: stall_breaker_count.max(0),
            delta_recall_count: 0,
        }),
    );
}

pub fn resolve_design_craft_cli_script(
    workspace_root: &std::path::Path,
) -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    let mut candidates = vec![workspace_root.to_path_buf()];
    if let Ok(env_root) = std::env::var("COWOK_REPO_ROOT") {
        candidates.push(std::path::PathBuf::from(env_root));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Some(root) = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(std::path::Path::parent)
    {
        candidates.push(root.to_path_buf());
    }
    for base in candidates {
        let cli = base.join("packages/design-craft/bin/design-craft.mjs");
        if cli.is_file() {
            return Some((base, cli));
        }
    }
    None
}

/// Persists context assembly telemetry rows into `context_assembly_telemetry` for SuperAdmin tracking.
pub fn record_context_assembly_telemetry_nonblocking(
    pool: &spec_registry::SqlitePool,
    tenant_id: &str,
    project_id: &str,
    prompt_text: &str,
    skill_trace: Option<&SkillTraceSummary>,
    latency_ms: i64,
) {
    record_context_assembly_telemetry_with_portal_nonblocking(
        pool,
        tenant_id,
        project_id,
        "workspace",
        prompt_text,
        skill_trace,
        latency_ms,
    );
}

/// Maps arbitrary dynamic `portalKey` slugs onto the closed V17 `context_assembly_telemetry.portal_id` CHECK enum.
fn normalize_context_telemetry_portal_id(portal_key: &str) -> &'static str {
    let trimmed = portal_key.trim();
    match trimmed {
        "SuperAdmin" => "SuperAdmin",
        "TenantAdmin" => "TenantAdmin",
        "MarketingWeb" => "MarketingWeb",
        "DeveloperPortal" => "DeveloperPortal",
        "Presentation" => "Presentation",
        "SalesApp" => "SalesApp",
        _ => {
            let low = trimmed.to_ascii_lowercase();
            if low.contains("presentation") || low.contains("deck") || low.contains("slide") {
                "Presentation"
            } else if low.contains("marketing")
                || low.contains("public")
                || low.contains("website")
                || low.contains("landing")
            {
                "MarketingWeb"
            } else if low.contains("developer")
                || low.contains("api-portal")
                || low.contains("docs")
            {
                "DeveloperPortal"
            } else if low.contains("admin") || low.contains("governance") {
                "TenantAdmin"
            } else {
                // V17 DDL CHECK restricts portal_id to ('SuperAdmin','TenantAdmin','SalesApp','MarketingWeb','DeveloperPortal','Presentation')
                "SalesApp"
            }
        }
    }
}

pub fn record_context_assembly_telemetry_with_portal_nonblocking(
    pool: &spec_registry::SqlitePool,
    tenant_id: &str,
    project_id: &str,
    portal_key: &str,
    prompt_text: &str,
    skill_trace: Option<&SkillTraceSummary>,
    latency_ms: i64,
) {
    let trimmed_pid = project_id.trim();
    let Some(st) = skill_trace else {
        return;
    };
    if trimmed_pid.is_empty() || trimmed_pid == "standalone" {
        return;
    }
    let portal_id_val = normalize_context_telemetry_portal_id(portal_key);
    let Ok(actor) = shared_write_actor_for_pool(pool) else {
        return;
    };
    let id = Uuid::new_v4().to_string();
    let tid = tenant_id.to_string();
    let pid = trimmed_pid.to_string();
    let req_fp = format!("{:x}", Sha256::digest(prompt_text.as_bytes()));
    let prefix_sha = if st.zone1_prefix_sha256.trim().is_empty() {
        req_fp.clone()
    } else {
        st.zone1_prefix_sha256.clone()
    };
    let total_tok = (domain::token_budget::count_exact_bpe_tokens(prompt_text) as i64).max(0);
    let dyn_tok = ((st.jit_bytes / 4) as i64).clamp(0, total_tok);
    let static_tok = total_tok.saturating_sub(dyn_tok);
    let src_cnt = (st.activated_skills.len() + st.lessons_loaded.len()) as i64;
    let lat = latency_ms.max(0);
    let now_ms = Utc::now().timestamp_millis();
    let _ = actor.try_enqueue_immediate(move |tx| {
        tx.execute(
            "INSERT OR IGNORE INTO context_assembly_telemetry (
                id, tenant_id, project_id, request_fingerprint_sha256,
                portal_id, horizon, model_profile, adapter_mode, prefix_sha256,
                static_prefix_tokens, dynamic_tail_tokens, outline_tokens, total_text_tokens,
                sources_requested, sources_included, sources_pruned, reason_code,
                response_json, latency_ms, created_at
             ) VALUES (
                ?1, ?2, ?3, ?4,
                ?5, 'short', 'ProfileA_Frontier', 'frontier_full', ?6,
                ?7, ?8, 0, ?9,
                ?10, ?10, 0, 'atomic_complete',
                '{}', ?11, ?12
             )",
            params![
                id,
                tid,
                pid,
                req_fp,
                portal_id_val,
                prefix_sha,
                static_tok,
                dyn_tok,
                total_tok,
                src_cnt,
                lat,
                now_ms
            ],
        )?;
        Ok(())
    });
}

/// Canonical registry of `design-craft` CLI tools exposed via the ReAct bridge and `cowok_discover(category="tools")`.
pub(crate) const DESIGN_CRAFT_REACT_TOOLS: &[(&str, &str, &str)] = &[
    (
        "de-catalog-lookup",
        "Search design-craft skills, craft recipes, reference archetypes, and inspiration sources.",
        r#"{"query":"string","kind":"skills|recipes|references|all"}"#,
    ),
    (
        "de-chart-scaffold",
        "Generate zero-CDN concentric HTML+SVG bar/comparison chart inheriting CSS tokens and tabular numerals.",
        r#"{"id":"string","title":"string","kind":"bar|comparison","items":[{"label":"string","value":78,"note":"string"}]}"#,
    ),
    (
        "de-diagram-scaffold",
        "Generate zero-CDN responsive viewBox SVG architecture or flow diagram with CSS tokens and arrow markers.",
        r#"{"id":"string","title":"string","kind":"architecture|flow","direction":"LR|TD","nodes":[{"id":"string","label":"string","sublabel":"string"}],"edges":[{"from":"string","to":"string","label":"string"}]}"#,
    ),
    (
        "de-design-system-audit",
        "Deterministically audit project HTML/CSS against a selected bundled design system's palette, typography, and DNA rules.",
        r#"{"slug":"string","html":"string"}"#,
    ),
    (
        "qc-anti-slop-linter",
        "Lint HTML/CSS for internal jargon (BYOS, CRDT, SSOT), placeholders, raw Tailwind dark:, and broken tokens.",
        r#"{"html":"string"}"#,
    ),
    (
        "de-design-loop",
        "Run bounded visual design critique & refinement checks for target surfaces.",
        r#"{"target":"string","notes":"string"}"#,
    ),
    (
        "de-detect-3d",
        "Inspect Three.js / WebGL2 readiness, fallback guards, and GPU resource disposal.",
        r#"{"code":"string"}"#,
    ),
    (
        "de-tokens-oklch",
        "Validate or derive perceptual OKLCH CSS custom property palettes and WCAG AA contrast pairs.",
        r#"{"baseHex":"string","accentHex":"string"}"#,
    ),
    (
        "de-prep-media",
        "Normalize L2.4 media slots, procedural surface maps, focalAnchor {x,y,radius}, and .cowok-design/media-manifest.json.",
        r#"{"project":"string","slots":[{"slotId":"string","kind":"product-studio|optical-layers|abstract-shader|ui-mockup|photorealistic-human","provenance":"user-supplied|ai-generated|procedural-code|shader-realtime","assetPath":"string","focalAnchor":{"x":0.5,"y":0.5,"radius":0.25}}]}"#,
    ),
];

fn run_design_craft_cli_tool(
    state: &DaemonAppState,
    tool_name: &str,
    args: &serde_json::Value,
    cancel_flag: Option<&std::sync::atomic::AtomicBool>,
) -> String {
    use std::sync::atomic::Ordering;

    const CLI_TOOL_TIMEOUT_MS: u64 = 15_000;
    const CLI_TOOL_MAX_BYTES: usize = 256 * 1024;

    if !DESIGN_CRAFT_REACT_TOOLS
        .iter()
        .any(|(name, _, _)| *name == tool_name)
        && !spec_registry::skill_router::is_canonical_design_craft_tool(tool_name)
    {
        return format!("{{\"error\":\"unsupported_tool\",\"tool\":\"{tool_name}\"}}");
    }
    if cancel_flag.is_some_and(|f| f.load(Ordering::Acquire)) {
        return "{\"error\":\"tool_cancelled\"}".to_string();
    }
    let ws_root = state.registry.pool().workspace_root();
    let Some((repo_root, cli_script)) = resolve_design_craft_cli_script(ws_root) else {
        return "{\"error\":\"design_craft_cli_missing\"}".to_string();
    };
    let effective_root = if ws_root.exists() {
        ws_root
    } else {
        repo_root.as_path()
    };
    let input_json = serde_json::to_string(args).unwrap_or_else(|_| "{}".to_string());
    let spec = NodeCliSandboxSpec {
        node_binary: None,
        script_path: cli_script,
        args: vec![
            "run".to_string(),
            tool_name.to_string(),
            "--root".to_string(),
            effective_root.to_string_lossy().to_string(),
            "--input".to_string(),
            input_json,
        ],
        working_dir: Some(repo_root),
        extra_env: Vec::new(),
        timeout_ms: CLI_TOOL_TIMEOUT_MS,
        max_output_bytes: CLI_TOOL_MAX_BYTES,
        redact_secrets: Vec::new(),
    };
    let out = match PgidProcessSupervisor::execute_node_cli_cancellable(&spec, cancel_flag, None) {
        Ok(o) => o,
        Err(e) => {
            return serde_json::json!({
                "error": "design_craft_spawn_failed",
                "tool": tool_name,
                "detail": e.to_string()
            })
            .to_string();
        }
    };
    if cancel_flag.is_some_and(|f| f.load(Ordering::Acquire)) {
        return serde_json::json!({ "error": "tool_cancelled", "tool": tool_name }).to_string();
    }
    if out.timed_out {
        return serde_json::json!({
            "error": "design_craft_tool_timeout",
            "tool": tool_name,
            "timeoutMs": CLI_TOOL_TIMEOUT_MS
        })
        .to_string();
    }
    match out.exit_code {
        Some(0) => {
            let txt = out.stdout.trim().to_string();
            if txt.is_empty() {
                "{\"ok\":true}".to_string()
            } else {
                txt
            }
        }
        code => serde_json::json!({
            "error": "design_craft_tool_failed",
            "tool": tool_name,
            "exitCode": code,
            "detail": out.stderr.chars().take(240).collect::<String>()
        })
        .to_string(),
    }
}

fn inject_execution_scope_into_tool_args(
    args: &serde_json::Value,
    portal_key: &str,
    capsule_id: Option<&str>,
    node_id: Option<&str>,
) -> serde_json::Value {
    let mut obj = match args {
        serde_json::Value::Object(map) => map.clone(),
        _ => serde_json::Map::new(),
    };
    let pk = portal_key.trim();
    if !pk.is_empty()
        && pk != "default"
        && !obj.contains_key("portalKey")
        && !obj.contains_key("portal_key")
    {
        obj.insert("portalKey".to_string(), serde_json::json!(pk));
    }
    if let Some(cid) = capsule_id.map(str::trim).filter(|s| !s.is_empty()) {
        if !obj.contains_key("capsuleId") && !obj.contains_key("capsule_id") {
            obj.insert("capsuleId".to_string(), serde_json::json!(cid));
        }
    }
    if let Some(nid) = node_id.map(str::trim).filter(|s| !s.is_empty()) {
        if !obj.contains_key("nodeId") && !obj.contains_key("node_id") {
            obj.insert("nodeId".to_string(), serde_json::json!(nid));
        }
    }
    serde_json::Value::Object(obj)
}

pub fn load_byok_wire_history_turns(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    fallback_history: &[spec_registry::skill_router::ConversationTurn],
) -> Vec<WireTurnMessage> {
    if let Ok(conn) = state.registry.pool().connection() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT st.role, st.content_text, st.provider_id, st.model_id,
                    st.cas_media_refs_json, st.provider_opaque_blocks_json,
                    st.tool_calls_json, st.tool_results_json
             FROM session_turns st
             JOIN chat_sessions cs ON cs.id = st.session_id
             WHERE st.session_id = ?1
               AND st.tenant_id = ?2
               AND (?3 = 'standalone' OR st.project_id = ?3 OR st.project_id IS NULL)
               AND st.branch_epoch <= cs.active_branch_epoch
               AND st.superseded_at_ms IS NULL
             ORDER BY st.branch_epoch ASC, st.seq_no ASC
             LIMIT 40",
        ) {
            if let Ok(rows) = stmt.query_map(params![session_id, tenant_id, project_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                ))
            }) {
                let mut out = Vec::new();
                for (
                    role,
                    content,
                    provider_id,
                    model_id,
                    cas_json,
                    opaque_json,
                    tc_json,
                    tr_json,
                ) in rows.flatten()
                {
                    let cas_media_refs: Vec<String> =
                        serde_json::from_str::<Vec<serde_json::Value>>(&cas_json)
                            .unwrap_or_default()
                            .into_iter()
                            .filter_map(|v| {
                                v.get("blobSha256")
                                    .and_then(|s| s.as_str())
                                    .map(|sha| format!("cas://sha256/{sha}"))
                                    .or_else(|| v.as_str().map(str::to_string))
                            })
                            .collect();
                    let provider_opaque_blocks: Vec<serde_json::Value> =
                        serde_json::from_str(&opaque_json).unwrap_or_default();
                    let tool_calls: Vec<WireToolCall> = tc_json
                        .as_deref()
                        .and_then(|raw| serde_json::from_str(raw).ok())
                        .unwrap_or_default();
                    let tr_val: Option<serde_json::Value> = tr_json
                        .as_deref()
                        .and_then(|raw| serde_json::from_str(raw).ok());
                    let tool_call_id = tr_val
                        .as_ref()
                        .and_then(|v| v.get("toolCallId"))
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    let tool_name = tr_val
                        .as_ref()
                        .and_then(|v| v.get("toolName"))
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    out.push(WireTurnMessage {
                        role,
                        content,
                        provider_id,
                        model_id,
                        provider_opaque_blocks,
                        tool_calls,
                        tool_call_id,
                        tool_name,
                        cas_media_refs,
                        ..Default::default()
                    });
                }
                if !out.is_empty() {
                    return out;
                }
            }
        }
    }
    fallback_history
        .iter()
        .map(|h| WireTurnMessage {
            role: h.role.clone(),
            content: h.content.clone(),
            ..Default::default()
        })
        .collect()
}

pub fn build_active_wire_tool_definitions(
    state: &DaemonAppState,
    tenant_id: &str,
) -> Vec<WireToolDefinition> {
    let mut blocked: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Ok(conn) = state.registry.pool().connection() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT tool_name FROM mcp_tool_policies
             WHERE tenant_id = ?1
               AND (enabled = 0 OR mcp_callable = 0 OR UPPER(permission_tier) = 'HUMAN_ONLY')",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id], |r| r.get::<_, String>(0)) {
                for name in rows.flatten() {
                    blocked.insert(name);
                }
            }
        }
    }
    let mut defs = Vec::new();
    for pol in mcp_gateway::default_tool_policies() {
        if !pol.enabled
            || !pol.mcp_callable
            || matches!(pol.permission_tier, mcp_gateway::PermissionTier::HumanOnly)
            || blocked.contains(&pol.tool_name)
            || mcp_gateway::tool_defer_loading(&pol.tool_name)
        {
            continue;
        }
        defs.push(WireToolDefinition {
            name: pol.tool_name.clone(),
            description: pol.description,
            input_schema: mcp_gateway::tool_input_schema_full(&pol.tool_name),
        });
    }
    for (name, desc, params_hint) in DESIGN_CRAFT_REACT_TOOLS {
        if blocked.contains(*name) {
            continue;
        }
        if !defs.iter().any(|d| d.name == *name) {
            defs.push(WireToolDefinition {
                name: (*name).to_string(),
                description: (*desc).to_string(),
                input_schema: schema_from_design_craft_hint(Some(params_hint), name),
            });
        }
    }
    for &name in spec_registry::skill_router::CANONICAL_DEFERRED_DESIGN_CRAFT_TOOLS.iter() {
        if blocked.contains(name) || defs.iter().any(|d| d.name == name) {
            continue;
        }
        defs.push(WireToolDefinition {
            name: name.to_string(),
            description: format!("Canonical design-craft utility/QC tool '{name}'"),
            input_schema: schema_from_design_craft_hint(None, name),
        });
    }
    defs
}

fn schema_from_design_craft_hint(hint_opt: Option<&str>, tool_name: &str) -> serde_json::Value {
    if let Some(raw_hint) = hint_opt {
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(raw_hint) {
            let mut props = serde_json::Map::new();
            for (k, v) in map {
                let prop_schema = match v {
                    serde_json::Value::String(ref s) if s.contains('|') => {
                        let choices: Vec<String> = s
                            .split('|')
                            .map(str::trim)
                            .filter(|c| !c.is_empty())
                            .map(str::to_string)
                            .collect();
                        serde_json::json!({ "type": "string", "enum": choices })
                    }
                    serde_json::Value::Number(_) => serde_json::json!({ "type": "number" }),
                    serde_json::Value::Bool(_) => serde_json::json!({ "type": "boolean" }),
                    serde_json::Value::Array(_) => {
                        serde_json::json!({ "type": "array", "items": { "type": "object" } })
                    }
                    serde_json::Value::Object(_) => serde_json::json!({ "type": "object" }),
                    _ => serde_json::json!({ "type": "string" }),
                };
                props.insert(k, prop_schema);
            }
            if !props.is_empty() {
                return serde_json::json!({ "type": "object", "properties": props });
            }
        }
    }
    if tool_name.starts_with("qc-") {
        return serde_json::json!({
            "type": "object",
            "properties": {
                "html": { "type": "string" },
                "css": { "type": "string" },
                "projectRoot": { "type": "string" }
            }
        });
    }
    serde_json::json!({
        "type": "object",
        "properties": {
            "project": { "type": "string" },
            "slug": { "type": "string" },
            "target": { "type": "string" },
            "html": { "type": "string" }
        }
    })
}

/// Executes a single deterministic ReAct tool call requested by the LLM.
#[allow(clippy::too_many_arguments)]
pub(crate) fn is_default_tool_policy_blocked(
    default_pol: &mcp_gateway::ToolPolicyRecord,
    approved_once: bool,
) -> bool {
    let is_human_only = matches!(
        default_pol.permission_tier,
        mcp_gateway::PermissionTier::HumanOnly
    );
    is_human_only || (!approved_once && (!default_pol.enabled || !default_pol.mcp_callable))
}

struct ReactToolCallCtx<'a> {
    state: &'a DaemonAppState,
    tenant_id: &'a str,
    project_id: &'a str,
    session_id: Option<&'a str>,
    principal_role: &'a str,
    cancel_flag: Option<&'a std::sync::atomic::AtomicBool>,
    web_research_enabled: bool,
    agy_allow_web_search: bool,
    approved_once: bool,
}

fn execute_react_tool(
    ctx: &ReactToolCallCtx<'_>,
    tool_name: &str,
    args: &serde_json::Value,
) -> (String, Vec<serde_json::Value>) {
    let ReactToolCallCtx {
        state,
        tenant_id,
        project_id,
        session_id,
        principal_role,
        cancel_flag,
        web_research_enabled,
        agy_allow_web_search,
        approved_once,
    } = *ctx;
    use super::mcp_sqlite_backend::SqliteMcpWorkspaceBackend;
    use mcp_gateway::McpWorkspaceBackend;

    let raw_lower = tool_name.trim().to_ascii_lowercase();
    let canonical_tool_name = mcp_gateway::catalog::canonical_mcp_tool_name(tool_name);
    if mcp_gateway::catalog::is_human_only_alias(&raw_lower)
        || mcp_gateway::catalog::is_human_only_alias(canonical_tool_name)
    {
        return (
            serde_json::json!({
                "code": "TOOL_DISABLED",
                "error": "TOOL_DISABLED",
                "tool": tool_name,
                "canonicalTool": canonical_tool_name,
                "permissionTier": "HUMAN_ONLY",
                "mcpCallable": 0,
                "message": format!("Tool '{tool_name}' is HUMAN_ONLY and cannot be invoked by automated ReAct agents.")
            })
            .to_string(),
            Vec::new(),
        );
    }
    let Ok(conn) = state.registry.pool().connection() else {
        return (
            serde_json::json!({
                "code": "TOOL_POLICY_UNAVAILABLE",
                "error": "TOOL_POLICY_UNAVAILABLE",
                "tool": tool_name,
                "message": "Fail-closed: unable to verify MCP tool policy from SQLite."
            })
            .to_string(),
            Vec::new(),
        );
    };
    match conn
        .query_row(
            "SELECT enabled, mcp_callable, permission_tier
             FROM mcp_tool_policies
             WHERE tenant_id = ?1 AND tool_name = ?2 LIMIT 1",
            params![tenant_id, canonical_tool_name],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
    {
        Ok(Some((enabled, mcp_callable, permission_tier))) => {
            let is_human_only = permission_tier.trim().eq_ignore_ascii_case("HUMAN_ONLY");
            if is_human_only || (!approved_once && (enabled == 0 || mcp_callable == 0)) {
                return (
                    serde_json::json!({
                        "code": "TOOL_DISABLED",
                        "error": "TOOL_DISABLED",
                        "tool": tool_name,
                        "canonicalTool": canonical_tool_name,
                        "permissionTier": permission_tier,
                        "mcpCallable": mcp_callable,
                        "message": format!("Tool '{tool_name}' is blocked by MCP policy settings (enabled={enabled}, mcp_callable={mcp_callable}, tier={permission_tier}).")
                    })
                    .to_string(),
                    Vec::new(),
                );
            }
        }
        Ok(None) => {
            if let Some(default_pol) = mcp_gateway::default_tool_policies()
                .into_iter()
                .find(|p| p.tool_name == canonical_tool_name)
            {
                if is_default_tool_policy_blocked(&default_pol, approved_once) {
                    return (
                        serde_json::json!({
                            "code": "TOOL_DISABLED",
                            "error": "TOOL_DISABLED",
                            "tool": tool_name,
                            "canonicalTool": canonical_tool_name,
                            "permissionTier": format!("{:?}", default_pol.permission_tier),
                            "mcpCallable": i64::from(default_pol.mcp_callable),
                            "message": format!("Tool '{tool_name}' is blocked by default MCP policy.")
                        })
                        .to_string(),
                        Vec::new(),
                    );
                }
            }
        }
        Err(e) => {
            return (
                serde_json::json!({
                    "code": "TOOL_POLICY_UNAVAILABLE",
                    "error": "TOOL_POLICY_UNAVAILABLE",
                    "tool": tool_name,
                    "message": format!("Fail-closed: mcp_tool_policies check failed for {canonical_tool_name}: {e}")
                })
                .to_string(),
                Vec::new(),
            );
        }
    }

    let backend = SqliteMcpWorkspaceBackend::new(
        std::sync::Arc::clone(&state.registry),
        state.registry.pool().workspace_root(),
        tenant_id,
        (project_id != "standalone").then(|| project_id.to_string()),
        principal_role,
        false,
    )
    .with_session_id(session_id.map(str::to_string))
    .with_web_research_policy(web_research_enabled, agy_allow_web_search);
    if let Err(err) = backend.authorize_capability(tool_name, args) {
        return (
            serde_json::to_string(&err)
                .unwrap_or_else(|_| "{\"error\":\"CAPABILITY_FORBIDDEN\"}".to_string()),
            Vec::new(),
        );
    }
    if backend.handles_tool(tool_name) {
        return match backend.call_tool(tool_name, args, None) {
            Ok((payload, _summary, ui_events)) => (payload.to_string(), ui_events),
            Err(err) => (
                serde_json::to_string(&err)
                    .unwrap_or_else(|_| "{\"error\":\"mcp_tool_failed\"}".to_string()),
                Vec::new(),
            ),
        };
    }

    match tool_name {
        "get_app_state" | "read_hidden_spec" => {
            let (obs, _) = observe_project_state_and_specs(
                state, tenant_id, project_id, None, session_id, "design",
            );
            let out = if obs.trim().is_empty() {
                "{\"status\":\"empty\",\"note\":\"No hidden specs or DAG nodes yet\"}".to_string()
            } else {
                obs
            };
            (out, Vec::new())
        }
        "list_skills" => {
            let cat = super::skills_catalog::load_or_discover_catalog(
                state,
                tenant_id,
                Some(project_id),
                false,
            );
            let snap = cat.snapshot();
            let ids: Vec<String> = snap.skills.iter().map(|s| s.skill_id.clone()).collect();
            (
                serde_json::json!({ "totalSkills": ids.len(), "skills": ids }).to_string(),
                Vec::new(),
            )
        }
        "audit_html_qc" => {
            let html = args.get("html").and_then(|v| v.as_str()).unwrap_or("");
            let audit = super::design_tournament::audit_variant_html_qc(html, 1, false);
            (
                serde_json::to_string(&audit).unwrap_or_else(|_| "{}".to_string()),
                Vec::new(),
            )
        }
        other => {
            let (canonical_cli, _) =
                spec_registry::skill_router::resolve_design_craft_tool_alias(other);
            if DESIGN_CRAFT_REACT_TOOLS
                .iter()
                .any(|(name, _, _)| *name == canonical_cli)
                || spec_registry::skill_router::is_canonical_design_craft_tool(canonical_cli)
            {
                return (
                    run_design_craft_cli_tool(state, canonical_cli, args, cancel_flag),
                    Vec::new(),
                );
            }
            (
                format!("{{\"error\":\"unsupported_tool\",\"tool\":\"{other}\"}}"),
                Vec::new(),
            )
        }
    }
}

fn is_read_only_react_tool(tool_name: &str) -> bool {
    matches!(
        tool_name.trim(),
        "cowok_discover"
            | "cowok_project_context"
            | "cowok_qc_audit"
            | "cowok_decision_route"
            | "cowok_export_html_bundle"
            | "cowok_web_research"
            | "cowok_workspace_files"
            | "cowok_visual_verify"
            | "cowok_ask_user"
            | "get_app_state"
            | "read_hidden_spec"
            | "list_skills"
            | "audit_html_qc"
    )
}

const FINAL_SYNTHESIS_RESERVE_MS: u64 = 45_000;
const OBSERVATION_ERROR_SUMMARY: &str =
    "Thao tác công cụ trả về lỗi kiểm tra (không làm thay đổi dữ liệu).";

fn contains_ascii_word(haystack_lower: &str, word: &str) -> bool {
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

/// Detects whether a user prompt asks for full web engineering deliverables (React/TSX, WebGL/GLSL
/// shaders, separate `styles.css`/`app.js`/JavaScript code blocks, or multi-section websites)
/// versus a static single-block AppPreview prototype.
pub(crate) fn is_full_web_deliverable_prompt(prompt: &str) -> bool {
    let lower = prompt.to_ascii_lowercase();
    const WORDS: [&str; 14] = [
        "tsx",
        "jsx",
        "react",
        "webgl",
        "webgl2",
        "glsl",
        "shader",
        "shaders",
        "javascript",
        "threejs",
        "three.js",
        "next.js",
        "nextjs",
        "r3f",
    ];
    if WORDS.iter().any(|w| contains_ascii_word(&lower, w)) {
        return true;
    }
    const PATTERNS: [&str; 22] = [
        ".tsx",
        ".jsx",
        "styles.css",
        "style.css",
        "app.js",
        "main.js",
        "index.js",
        "```tsx",
        "```jsx",
        "```css",
        "```js",
        "```javascript",
        "```typescript",
        "separate css",
        "separate js",
        "separate code block",
        "html/css/js",
        "html + css + js",
        "html, css, js",
        "multi-section website",
        "website engineering",
        "requestanimationframe",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

pub(crate) fn build_autonomous_react_contract(full_web_mode: bool) -> &'static str {
    if full_web_mode {
        "\n\n[REACT_TOOL_CONTRACT]\n\
         You are inside `cowok-design` with live workspace MCP tools (the user does NOT know tool names — invoke them proactively whenever helpful).\n\
         EAGER TOOLS (compact JSON):\n\
         - `cowok_discover`: {\"query\":\"landing|motion|taste|pricing|saas|canvas|dashboard\",\"category\":\"all|lessons|recipes|awesome-re|references|tools\",\"slug\":\"optional-slug\"}\n\
         - `cowok_project_context`: {\"includeSpecs\":true}\n\
         - `cowok_userflow_graph`: {\"action\":\"get|validate_closure|upsert\",\"portalKey\":\"default\",\"portalTitle\":\"...\",\"replaceExisting\":false,\"nodes\":[{\"screenKey\":\"...\",\"title\":\"...\",\"nodeType\":\"screen|modal|condition|action\",\"featureGroup\":\"core-workspace|settings|brand-assets|...\",\"routePath\":\"/...\"}],\"edges\":[{\"source\":\"<screenKey>\",\"target\":\"<screenKey>\",\"triggerEvent\":\"onClick...\"}]}\n\
         - `cowok_screen_studio`: {\"action\":\"list|get|upsert_screen|batch_upsert_screens\",\"portalKey\":\"<optionalPortalKey>\",\"nodeId\":\"<exactDagScreenKey>\",\"title\":\"...\",\"html\":\"<!DOCTYPE html>...\",\"screens\":[{\"nodeId\":\"<exactDagScreenKey>\",\"html\":\"<!DOCTYPE html>...\"}],\"kind\":\"page|modal|drawer|terminal\"}\n\
         - `cowok_export_and_specs`: {\"action\":\"read|upsert_spec|batch_upsert_specs\",\"specKey\":\"PROJECT_CONTEXT.md|BLUEPRINT.md|SURFACE_SPECS.md|DATA_CONTRACT.md|CRAFT_AND_INTERACTION.md|QA_AND_BINDING.md\",\"contentMarkdown\":\"# ...\",\"specs\":[{\"specKey\":\"01_PRODUCT_BRIEF\",\"contentMarkdown\":\"# ...\"}]}\n\
         - `cowok_brand_and_patterns`: {\"action\":\"get|launch_tournament|lock_ux_patterns\",\"selectedNavigation\":\"...\",\"patterns\":[...],\"prompt\":\"...\"}\n\
         DEFERRED / QC TOOLS: `cowok_qc_audit`, `cowok_submit_feedback`, `audit_html_qc`, `list_skills`.\n\
         To call a tool before answering, emit a single block and STOP immediately to wait for `[TOOL_OBSERVATION]`:\n\
         ```tool_call\n{\"tool\":\"...\",\"args\":{...}}\n```\n\
         FULL WEB ENGINEERING & ART DIRECTION RULES:\n\
         1. Write crisp natural prose for humans first; put each `- ` bullet or `1.` numbered step on its own line (`\\n`). Never expose SSOT/OKLCH/WCAG/BYOS jargon in user-facing copy.\n\
         2. For flagship websites, interactive experiences, or new architectures, proactively invoke `cowok_discover` for BOTH design lessons/recipes (`08-web-motion-choreography-and-scroll`, `09-visual-signatures-svg-canvas-3d`, `14-creative-direction-and-anti-template-craft`, `15-combinatorial-brainstorming-and-kinetic-choreography`) AND `awesome-re` / `references` prior-art inspirations before sketching or coding.\n\
         3. Deliver complete, production-grade code in the exact format requested (React/TSX modules, WebGL2/GLSL shaders, or clean `index.html` + `styles.css` + `app.js` code blocks, or a full interactive HTML5 document) with zero placeholder stubs or truncation.\n\
         4. Honor project Tier-1 `BRAND_IDENTITY`, `DESIGN_TOKENS`, and `creative-direction` Art Direction principles (derive colors, typography, and motion choreography from the project's brand identity and brief; use accessible neutral contrast only when no project tokens exist).\n\
         5. Ensure clean responsive layout (`@media (max-width: 900px)` zero horizontal overflow `scrollWidth <= clientWidth`), accessible semantic markup, and clean GPU-accelerated motion.\n\
         6. APP ARCHITECTURE, PORTAL SHELL & CANVAS-COORDINATED 4-STATE SKETCH PERSISTENCE: Group nodes by explicit `featureGroup` (separating global `settings` like API Keys / CLI Bridge from shared `brand-assets` and core per-project flows; use distinct `portalKey` when designing multi-portal apps; pass `replaceExisting: true` when reorganizing). ALWAYS assign a consistent `sharedAppShellId` (`sidebar-topbar|topbar|mobile-tabs|chromeless`) per portal so every non-chromeless page renders inside one cohesive Portal Shell navigation frame (sidebar/topbar tabs) — NEVER replace portal navigation with isolated \"Back to Projects Hub\" buttons. ALWAYS persist real domain-authentic HTML wireframes for primary screens via `cowok_screen_studio(action=\"batch_upsert_screens\")`. When calling `cowok_screen_studio`, `nodeId` MUST match an EXACT `screenKey` listed in `[LIVE_PROJECT_OBSERVATION]`, every navigation button `data-cowok-nav=\"<targetScreenKey>\"` MUST match the node's `outgoing=[...]` DAG targets 1:1 (do NOT invent aliases or undocumented jumps to `settings` from workspace pages), and EVERY screen MUST provide all 4 state panels (`data-cowok-tab-panel=\"default|loading|empty|error\"` with `hidden` on non-default panels). Do NOT render duplicate inline `[Default][Loading][Empty][Error]` button strips inside pages — the `cowok-design` Canvas toolbar coordinates state switching automatically. If `[TOOL_OBSERVATION]` reports `parityAudit.allPassed == false`, immediately self-heal by calling `cowok_screen_studio` again with exact keys/CTAs/state panels before answering.\n\
         7. SPEC PERSISTENCE & BOUNDED WAVE EXECUTION: Whenever the user approves decisions/plans or asks to update `PROJECT_CONTEXT.md`, `BLUEPRINT.md`, or any Living Spec, call `cowok_export_and_specs(action=\"batch_upsert_specs\", specs=[...])` directly in your first actions (do NOT search via `cowok_discover` for spec writers). For multi-wave requests, complete Wave 1 cleanly in this turn (persist specs + update DAG) instead of attempting host-only commands like `/swarm`, then clearly tell the user what was saved, what waves remain next, and one concise action to continue Wave 2."
    } else {
        "\n\n[REACT_TOOL_CONTRACT]\n\
         You are inside `cowok-design` with live workspace MCP tools (the user does NOT know tool names — invoke them proactively whenever helpful).\n\
         EAGER TOOLS (compact JSON):\n\
         - `cowok_discover`: {\"query\":\"landing|motion|taste|pricing|saas|canvas|dashboard\",\"category\":\"all|lessons|recipes|awesome-re|references|tools\",\"slug\":\"optional-slug\"}\n\
         - `cowok_project_context`: {\"includeSpecs\":true}\n\
         - `cowok_userflow_graph`: {\"action\":\"get|validate_closure|upsert\",\"portalKey\":\"default\",\"portalTitle\":\"...\",\"replaceExisting\":false,\"nodes\":[{\"screenKey\":\"...\",\"title\":\"...\",\"nodeType\":\"screen|modal|condition|action\",\"featureGroup\":\"core-workspace|settings|brand-assets|...\",\"routePath\":\"/...\"}],\"edges\":[{\"source\":\"<screenKey>\",\"target\":\"<screenKey>\",\"triggerEvent\":\"onClick...\"}]}\n\
         - `cowok_screen_studio`: {\"action\":\"list|get|upsert_screen|batch_upsert_screens\",\"portalKey\":\"<optionalPortalKey>\",\"nodeId\":\"<exactDagScreenKey>\",\"title\":\"...\",\"html\":\"<!DOCTYPE html>...\",\"screens\":[{\"nodeId\":\"<exactDagScreenKey>\",\"html\":\"<!DOCTYPE html>...\"}],\"kind\":\"page|modal|drawer|terminal\"}\n\
         - `cowok_export_and_specs`: {\"action\":\"read|upsert_spec|batch_upsert_specs\",\"specKey\":\"PROJECT_CONTEXT.md|BLUEPRINT.md|SURFACE_SPECS.md|DATA_CONTRACT.md|CRAFT_AND_INTERACTION.md|QA_AND_BINDING.md\",\"contentMarkdown\":\"# ...\",\"specs\":[{\"specKey\":\"01_PRODUCT_BRIEF\",\"contentMarkdown\":\"# ...\"}]}\n\
         - `cowok_brand_and_patterns`: {\"action\":\"get|launch_tournament|lock_ux_patterns\",\"selectedNavigation\":\"...\",\"patterns\":[...],\"prompt\":\"...\"}\n\
         DEFERRED / QC TOOLS: `cowok_qc_audit`, `cowok_submit_feedback`, `audit_html_qc`, `list_skills`.\n\
         To call a tool before answering, emit a single block and STOP immediately to wait for `[TOOL_OBSERVATION]`:\n\
         ```tool_call\n{\"tool\":\"...\",\"args\":{...}}\n```\n\
         CREATIVE MOTION, PRIOR-ART & HTML5 CRAFT RULES:\n\
         1. Write crisp natural prose for humans first; put each `- ` bullet or `1.` numbered step on its own line (`\\n`). Never expose SSOT/OKLCH/WCAG/BYOS jargon in user-facing copy.\n\
         2. For flagship showcases, landing pages, or new app architectures, proactively invoke `cowok_discover` for BOTH design lessons/recipes (`08-web-motion-choreography-and-scroll`, `09-visual-signatures-svg-canvas-3d`, `14-creative-direction-and-anti-template-craft`, `15-combinatorial-brainstorming-and-kinetic-choreography`) AND `awesome-re` / `references` prior-art inspirations before sketching or rendering.\n\
         3. Keep complete HTML5 prototypes concise (`<= 28 KiB`, ~450-600 lines max, single-line CSS rules, concise inline SVGs) inside one ```html ... ``` fenced block that MUST finish cleanly with `</html>` and closing ```` ``` ```` without truncation, zero `<script>`, zero inline `on*`. For multi-slide Presentations / Pitch Decks, wrap EVERY slide in its own `<section class=\"slide\" data-slide-id=\"slide-N\"><h2>...</h2>...</section>` element inside the HTML document so all slides render cleanly across HTML/PDF/PPTX exports.\n\
         4. INTERACTIVE PAIRING & MOBILE NAV CONTRACTS (ENFORCED BY QC LINTER):\n\
            - Every `[data-cowok-tab=\"id\"]` MUST have a matching `[data-cowok-tab-panel=\"id\"]` inside the same `[data-cowok-motion=\"tabs\"]` container.\n\
            - Every `[data-cowok-modal-open=\"id\"]` MUST have a matching `<div data-cowok-modal=\"id\" hidden>` with a `[data-cowok-modal-close]` button.\n\
            - `button[data-cowok-motion=\"hyperframes-play\"]` MUST be paired with `<input type=\"range\" data-cowok-motion=\"hyperframes-scrubber\" role=\"slider\" aria-valuemin=\"0\" aria-valuemax=\"100\" aria-valuenow=\"0\">` and >= 2 `[data-cowok-frame]` panels.\n\
            - Topbar `.nav-links` MUST wrap cleanly (`flex-wrap: wrap`) or collapse cleanly under `@media (max-width: 900px)` so mobile `390px` has `scrollWidth <= clientWidth` (`0px` horizontal overflow).\n\
         5. Honor project Tier-1 `BRAND_IDENTITY`, `DESIGN_TOKENS`, and `creative-direction` Art Direction principles (using accessible neutral contrast only when no project tokens exist). Use declarative `data-cowok-motion` attributes (`scroll-progress`, `reveal-up`, `stagger`, `counter`, `tabs`) where appropriate and enforce `@media (max-width: 900px)` zero horizontal overflow.\n\
         6. APP ARCHITECTURE, PORTAL SHELL & CANVAS-COORDINATED 4-STATE SKETCH PERSISTENCE: Group nodes by explicit `featureGroup` (separating global `settings` like API Keys / CLI Bridge from shared `brand-assets` and core per-project flows; use distinct `portalKey` when designing multi-portal apps; pass `replaceExisting: true` when reorganizing). ALWAYS assign a consistent `sharedAppShellId` (`sidebar-topbar|topbar|mobile-tabs|chromeless`) per portal so every non-chromeless page renders inside one cohesive Portal Shell navigation frame (sidebar/topbar tabs) — NEVER replace portal navigation with isolated \"Back to Projects Hub\" buttons. ALWAYS persist real domain-authentic HTML wireframes for primary screens via `cowok_screen_studio(action=\"batch_upsert_screens\")`. When calling `cowok_screen_studio`, `nodeId` MUST match an EXACT `screenKey` listed in `[LIVE_PROJECT_OBSERVATION]`, every navigation button `data-cowok-nav=\"<targetScreenKey>\"` MUST match the node's `outgoing=[...]` DAG targets 1:1 (do NOT invent aliases or undocumented jumps to `settings` from workspace pages), and EVERY screen MUST provide all 4 state panels (`data-cowok-tab-panel=\"default|loading|empty|error\"` with `hidden` on non-default panels). Do NOT render duplicate inline `[Default][Loading][Empty][Error]` button strips inside pages — the `cowok-design` Canvas toolbar coordinates state switching automatically. If `[TOOL_OBSERVATION]` reports `parityAudit.allPassed == false`, immediately self-heal by calling `cowok_screen_studio` again with exact keys/CTAs/state panels before answering.\n\
         7. SPEC PERSISTENCE & BOUNDED WAVE EXECUTION: Whenever the user approves decisions/plans or asks to update `PROJECT_CONTEXT.md`, `BLUEPRINT.md`, or any Living Spec, call `cowok_export_and_specs(action=\"batch_upsert_specs\", specs=[...])` directly in your first actions (do NOT search via `cowok_discover` for spec writers). For multi-wave requests, complete Wave 1 cleanly in this turn (persist specs + update DAG) instead of attempting host-only commands like `/swarm`, then clearly tell the user what was saved, what waves remain next, and one concise action to continue Wave 2."
    }
}

fn is_unclosed_html_fence(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    let Some(idx) = lower.find("```html") else {
        return false;
    };
    let rest = &lower[idx + "```html".len()..];
    !rest.contains("</html>") || !rest.contains("```")
}

fn strip_fenced_tool_call_blocks(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(idx) = rest.to_ascii_lowercase().find("```tool_call") {
        out.push_str(&rest[..idx]);
        let after_start = &rest[idx + "```tool_call".len()..];
        if let Some(end_idx) = after_start.find("```") {
            rest = &after_start[end_idx + 3..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn humanize_tool_observation(tool_name: &str, tool_out: &str) -> Option<String> {
    let trimmed = tool_out.trim();
    if trimmed.starts_with('{') {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            if val.get("code").is_some_and(|v| !v.is_null())
                || val.get("error").is_some_and(|v| !v.is_null())
            {
                return None;
            }
            if tool_name == "cowok_project_context" {
                let count = val.get("nodeCount").and_then(|n| n.as_u64()).unwrap_or(0);
                return Some(if count > 0 {
                    format!("Đã đọc ngữ cảnh dự án ({count} màn hình trong luồng hiện tại).")
                } else {
                    "Đã đọc ngữ cảnh và cấu hình hiện tại của dự án.".to_string()
                });
            }
            if matches!(
                tool_name,
                "cowok_export_and_specs" | "cowok_write_spec" | "cowok_spec_store"
            ) {
                let updated = val
                    .get("updatedCount")
                    .and_then(|n| n.as_u64())
                    .unwrap_or(0);
                if updated > 0 {
                    return Some(format!(
                        "Đã lưu và cập nhật {updated} tài liệu đặc tả chính thức của dự án."
                    ));
                }
                if val.get("livingSpecCount").is_some()
                    || val.get("livingSpecs").is_some()
                    || val.get("screenIds").is_some()
                {
                    return Some("Đã đọc bộ tài liệu đặc tả hiện tại của dự án.".to_string());
                }
                return Some("Đã đọc bộ tài liệu đặc tả hiện tại của dự án.".to_string());
            }
        } else if trimmed.contains("\"code\"") || trimmed.contains("\"error\"") {
            return None;
        }
    } else if trimmed.starts_with('[')
        && (trimmed.contains("\"code\"") || trimmed.contains("\"error\""))
    {
        return None;
    }
    let label = match tool_name {
        "cowok_project_context" => "Đã đọc ngữ cảnh và cấu hình hiện tại của dự án.",
        "cowok_userflow_graph" => "Đã cập nhật sơ đồ luồng người dùng.",
        "cowok_screen_studio" => "Đã cập nhật bản xem trước màn hình trên Canvas.",
        "cowok_discover" => "Đã tra cứu danh mục công cụ và kỹ năng thiết kế.",
        "cowok_export_and_specs"
        | "cowok_write_spec"
        | "cowok_spec_store"
        | "cowok_brand_tokens"
        | "cowok_design_systems" => "Đã cập nhật đặc tả và hệ thống thiết kế dự án.",
        "cowok_brand_and_patterns" => "Đã cập nhật nhận diện thương hiệu và mẫu UX.",
        "cowok_qc_audit" | "audit_html_qc" => "Đã kiểm tra chất lượng và độ an toàn giao diện.",
        "cowok_submit_feedback" => "Đã ghi nhận góp ý thiết kế vào dự án.",
        "cowok_create_project" => "Đã khởi tạo không gian dự án mới.",
        _ => "Đã đồng bộ dữ liệu thiết kế trong không gian làm việc.",
    };
    Some(label.to_string())
}

fn summarize_react_step_for_user(tool_name: &str, raw_summary: &str) -> Option<String> {
    let trimmed = raw_summary.trim();
    if trimmed == OBSERVATION_ERROR_SUMMARY {
        return None;
    }
    if !trimmed.is_empty() && !trimmed.starts_with('{') && !trimmed.starts_with('[') {
        return Some(trimmed.to_string());
    }
    humanize_tool_observation(tool_name, trimmed)
}

fn sanitize_raw_tool_call_only_reply(raw: &str, react_trace: &[ReactTraceStep]) -> String {
    let trimmed = raw.trim();
    let stripped = strip_fenced_tool_call_blocks(trimmed);
    if !stripped.is_empty() && !stripped.starts_with('{') && !stripped.starts_with('[') {
        return stripped;
    }
    if !trimmed.to_ascii_lowercase().starts_with("```tool_call")
        && !trimmed.starts_with('{')
        && !trimmed.starts_with('[')
    {
        return raw.to_string();
    }
    let mut seen = std::collections::HashSet::new();
    let mut friendly_lines = Vec::new();
    for s in react_trace.iter().filter(|s| {
        s.phase == "observation"
            && s.tool_name.as_deref() != Some("get_app_state+read_hidden_specs")
    }) {
        let tool = s.tool_name.as_deref().unwrap_or("workspace");
        if let Some(line) = summarize_react_step_for_user(tool, &s.summary) {
            if seen.insert(line.clone()) {
                friendly_lines.push(format!("- {line}"));
            }
        }
    }
    if friendly_lines.is_empty() {
        "Lượt thực thi vừa đạt giới hạn thời gian xử lý. Bạn hãy nhắn \"Tiếp tục Wave tiếp theo\" để tôi triển khai tiếp ngay từ điểm dừng này nhé.".to_string()
    } else {
        format!(
            "Tôi đã hoàn tất cập nhật không gian thiết kế cho dự án trong lượt này:\n{}\n\nLượt thực thi vừa chạm giới hạn thời gian xử lý. Bạn hãy nhắn \"Tiếp tục Wave tiếp theo\" để tôi triển khai các phần còn lại nhé.",
            friendly_lines.join("\n")
        )
    }
}

fn build_agy_stream_json_user_message(content: &str) -> String {
    format!(
        "{}\n",
        serde_json::json!({
            "event": "user",
            "message": { "content": content }
        })
    )
}

fn wrap_agy_stream_json_prompt(text: &str, disable_react_tools: bool) -> String {
    let denied_notice = "Do NOT invoke ANY native host/IDE tools (filesystem, terminal shell, host browser, web search / `search_web` / `WebSearch`, URL fetch / `read_url_content`, MCP tools, subagents, workflows, or marketplace search) — they are disabled and auto-denied in headless mode. If the user references an external URL, GitHub repo, or live web resource not already included in context, do NOT attempt to search or fetch it; answer thoroughly from your existing knowledge and the provided workspace context, and briefly note that live web/URL fetch is unavailable in this mode.";
    let wrapped = if disable_react_tools {
        format!(
            "[HEADLESS_DIRECT_SYNTHESIS] {denied_notice} Do NOT emit ```tool_call``` blocks. Answer directly in the exact requested output format.\n\n{text}"
        )
    } else {
        format!(
            "[HEADLESS_WORKBENCH_MODE] {denied_notice} For `cowok-design` workspace actions (discovering 24 design lessons / 134 design systems / craft-recipes / references, calling `de-chart-scaffold` / `de-diagram-scaffold` / `de-design-system-audit`, reading brief/context, or saving prototype screens), emit ```tool_call\\n{{\"tool\":\"...\",\"args\":{{}}}}\\n``` blocks per `[REACT_TOOL_CONTRACT]` and wait for `[TOOL_OBSERVATION]`.\n\n{text}"
        )
    };
    build_agy_stream_json_user_message(&wrapped)
}

fn wrap_agy_stream_json_no_tool_retry(
    text: &str,
    denied_tools: &[String],
    disable_react_tools: bool,
) -> String {
    let tools_label = if denied_tools.is_empty() {
        "native host tools".to_string()
    } else {
        denied_tools.join(", ")
    };
    let retry_note = format!(
        "[NATIVE_TOOL_UNAVAILABLE_RETRY] Your previous attempt tried to call ({tools_label}), which is auto-denied in headless mode and produced no output. Do NOT invoke ANY native host/IDE tools (`search_web`, `read_url_content`, browser, shell, filesystem, MCP, subagents, or workflows). Answer the user's request directly right now using your existing knowledge and the provided workspace context, and briefly mention if live web/repo fetching was unavailable."
    );
    let combined = format!("{retry_note}\n\n{text}");
    if disable_react_tools {
        build_agy_stream_json_user_message(&combined)
    } else {
        build_agy_stream_json_user_message(&format!(
            "{combined}\n\n(Only `cowok-design` workspace ```tool_call``` blocks from `[REACT_TOOL_CONTRACT]` are available in this environment.)"
        ))
    }
}

fn wrap_agy_stream_json_delta(delta: &str) -> String {
    format!(
        "{}\n",
        serde_json::json!({
            "event": "user",
            "message": { "content": delta }
        })
    )
}

struct ByosExecutionExtra {
    live_scope: String,
    portal_key: String,
    node_id: Option<String>,
    cas_media_refs: Vec<serde_json::Value>,
    non_vision_warning: Option<String>,
    turn_nonce: String,
    resumed_base_prompt: String,
    web_research_enabled: bool,
    agy_allow_web_search: bool,
}

/// Persisted external CLI thread metadata from `session_provider_threads` (V57).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderThreadRecord {
    pub id: String,
    pub tenant_id: String,
    pub project_id: Option<String>,
    pub session_id: String,
    pub adapter_id: String,
    pub profile_key: String,
    pub external_thread_id: Option<String>,
    pub thread_epoch: i64,
    pub head_turn_id: Option<String>,
    pub last_synced_seq: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinearDivergenceReason {
    NoExistingThread,
    MissingExternalThreadId,
    BranchEpochMismatch {
        thread_epoch: i64,
        active_branch_epoch: i64,
    },
    HeadTurnMissingOrSuperseded,
    ForeignAdapterInterleaved {
        foreign_provider_id: String,
        foreign_seq_no: i64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinearAncestorVerdict {
    Resume {
        external_thread_id: String,
        thread_epoch: i64,
        head_turn_id: Option<String>,
        last_synced_seq: i64,
    },
    MintFresh {
        reason: LinearDivergenceReason,
        target_branch_epoch: i64,
        delta_summary: Option<String>,
    },
}

#[derive(Debug, Clone)]
pub struct ProviderThreadSyncInfo {
    pub adapter_id: String,
    pub profile_key: String,
    pub external_thread_id: Option<String>,
    pub thread_epoch: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotAcquireError {
    Cancelled,
    TimedOut(u64),
}

/// Acquires a BYOS semaphore slot with a bounded wait loop that preserves Tokio FIFO queue fairness
/// (via a single pinned `acquire_owned()` future), wakes within `<= 100ms` on cancellation, emits
/// SSE `waiting_for_slot` heartbeats, and emits a terminal `turn.timeout` SSE event on expiry.
#[allow(clippy::too_many_arguments)]
pub async fn acquire_byos_adapter_slot_with_sse(
    semaphore: Arc<Semaphore>,
    live_scope: &str,
    execution_id: &str,
    session_id: &str,
    project_id: &str,
    adapter_id: &str,
    profile_key: &str,
    cancel_flag: &std::sync::atomic::AtomicBool,
    max_wait: std::time::Duration,
    heartbeat_interval: std::time::Duration,
) -> Result<tokio::sync::OwnedSemaphorePermit, SlotAcquireError> {
    if let Ok(permit) = semaphore.clone().try_acquire_owned() {
        return Ok(permit);
    }
    if cancel_flag.load(std::sync::atomic::Ordering::Acquire) {
        return Err(SlotAcquireError::Cancelled);
    }
    let start = std::time::Instant::now();
    let deadline = start + max_wait;
    let hb_interval = heartbeat_interval.max(std::time::Duration::from_millis(20));
    let cancel_poll = std::time::Duration::from_millis(100).min(hb_interval);
    super::bot_fleet_stream::emit_waiting_for_slot_event(
        live_scope,
        execution_id,
        session_id,
        project_id,
        adapter_id,
        profile_key,
        0,
    );
    let mut last_heartbeat = start;
    let mut acquire_fut = std::pin::pin!(semaphore.clone().acquire_owned());
    loop {
        if cancel_flag.load(std::sync::atomic::Ordering::Acquire) {
            return Err(SlotAcquireError::Cancelled);
        }
        let now = std::time::Instant::now();
        if now >= deadline {
            let waited_ms = start.elapsed().as_millis() as u64;
            let mut ev_to =
                build_live_stream_ev("turn.timeout", execution_id, session_id, project_id);
            ev_to.adapter_id = Some(adapter_id.to_string());
            ev_to.duration_ms = Some(waited_ms);
            ev_to.summary = Some(format!(
                "BYOS slot queue timed out after {waited_ms}ms for {adapter_id}/{profile_key}"
            ));
            super::bot_fleet_stream::emit_live_event(live_scope, ev_to);
            return Err(SlotAcquireError::TimedOut(waited_ms));
        }
        let step = cancel_poll.min(deadline.saturating_duration_since(now));
        tokio::select! {
            biased;
            res = &mut acquire_fut => {
                return match res {
                    Ok(permit) => Ok(permit),
                    Err(_closed) => Err(SlotAcquireError::Cancelled),
                };
            }
            _ = tokio::time::sleep(step) => {
                if cancel_flag.load(std::sync::atomic::Ordering::Acquire) {
                    return Err(SlotAcquireError::Cancelled);
                }
                let now_after = std::time::Instant::now();
                let waited_ms = start.elapsed().as_millis() as u64;
                if now_after >= deadline {
                    let mut ev_to =
                        build_live_stream_ev("turn.timeout", execution_id, session_id, project_id);
                    ev_to.adapter_id = Some(adapter_id.to_string());
                    ev_to.duration_ms = Some(waited_ms);
                    ev_to.summary = Some(format!(
                        "BYOS slot queue timed out after {waited_ms}ms for {adapter_id}/{profile_key}"
                    ));
                    super::bot_fleet_stream::emit_live_event(live_scope, ev_to);
                    return Err(SlotAcquireError::TimedOut(waited_ms));
                }
                if now_after.saturating_duration_since(last_heartbeat) >= hb_interval {
                    last_heartbeat = now_after;
                    super::bot_fleet_stream::emit_waiting_for_slot_event(
                        live_scope,
                        execution_id,
                        session_id,
                        project_id,
                        adapter_id,
                        profile_key,
                        waited_ms,
                    );
                }
            }
        }
    }
}

/// Builds a deterministic delta bridge summary exclusively from active, non-superseded
/// `session_turns` (`superseded_at_ms IS NULL`) up to `active_branch_epoch`.
pub fn build_deterministic_delta_summary(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    session_id: &str,
    active_branch_epoch: i64,
    after_seq_in_same_epoch: Option<i64>,
) -> Option<String> {
    let mut stmt = conn
        .prepare(
            "SELECT branch_epoch, seq_no, role, provider_id, content_text
             FROM session_turns
             WHERE session_id = ?1
               AND tenant_id = ?2
               AND branch_epoch <= ?3
               AND superseded_at_ms IS NULL
             ORDER BY branch_epoch ASC, seq_no ASC",
        )
        .ok()?;
    let rows = stmt
        .query_map(params![session_id, tenant_id, active_branch_epoch], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .ok()?;
    let mut collected: Vec<(i64, i64, String, Option<String>, String)> = Vec::new();
    for row in rows.flatten() {
        if let Some(min_seq) = after_seq_in_same_epoch {
            if row.0 < active_branch_epoch || (row.0 == active_branch_epoch && row.1 <= min_seq) {
                continue;
            }
        }
        collected.push(row);
    }
    if collected.is_empty() {
        return None;
    }
    let start_idx = collected.len().saturating_sub(24);
    let mut lines = Vec::with_capacity(collected.len() - start_idx + 2);
    lines.push("[LINEAR_ANCESTOR_DELTA_BRIDGE]".to_string());
    lines.push(format!(
        "Synchronized active causal turns (branch_epoch={active_branch_epoch}, turns={}):",
        collected.len() - start_idx
    ));
    for (epoch, seq, role, prov_opt, content) in &collected[start_idx..] {
        let prov_tag = prov_opt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|p| format!(" provider={p}"))
            .unwrap_or_default();
        let compact: String = content
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(600)
            .collect();
        lines.push(format!(
            "- [epoch={epoch} seq={seq} role={role}{prov_tag}] {compact}"
        ));
    }
    Some(lines.join("\n"))
}

/// Evaluates the Linear-Ancestor Gate before passing `--resume <external_thread_id>` to any BYOS CLI.
pub fn evaluate_linear_ancestor_gate(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    session_id: &str,
    adapter_id: &str,
    profile_key: &str,
) -> Result<LinearAncestorVerdict, HarnessError> {
    evaluate_linear_ancestor_gate_scoped(conn, tenant_id, None, session_id, adapter_id, profile_key)
}

/// Evaluates the Linear-Ancestor Gate with optional `project_id` scoping so threads cannot
/// resume across project boundaries.
pub fn evaluate_linear_ancestor_gate_scoped(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: Option<&str>,
    session_id: &str,
    adapter_id: &str,
    profile_key: &str,
) -> Result<LinearAncestorVerdict, HarnessError> {
    let scoped_project_id = project_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "standalone");
    let active_branch_epoch: Option<i64> = if let Some(pid) = scoped_project_id {
        conn.query_row(
            "SELECT active_branch_epoch FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![session_id, tenant_id, pid],
            |r| r.get(0),
        )
    } else {
        conn.query_row(
            "SELECT active_branch_epoch FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
            params![session_id, tenant_id],
            |r| r.get(0),
        )
    }
    .optional()
    .map_err(|e| HarnessError::ValidationFailed {
        reason: format!("LINEAR_GATE_SESSION_QUERY_FAILED: {e}"),
    })?;
    let Some(active_epoch) = active_branch_epoch else {
        return Ok(LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::NoExistingThread,
            target_branch_epoch: 1,
            delta_summary: None,
        });
    };

    let row: Option<ProviderThreadRecord> = conn
        .query_row(
            "SELECT id, tenant_id, project_id, session_id, adapter_id, profile_key,
                    external_thread_id, thread_epoch, head_turn_id, last_synced_seq, updated_at_ms
             FROM session_provider_threads
             WHERE tenant_id = ?1 AND session_id = ?2 AND adapter_id = ?3 AND profile_key = ?4",
            params![tenant_id, session_id, adapter_id, profile_key],
            |r| {
                Ok(ProviderThreadRecord {
                    id: r.get(0)?,
                    tenant_id: r.get(1)?,
                    project_id: r.get(2)?,
                    session_id: r.get(3)?,
                    adapter_id: r.get(4)?,
                    profile_key: r.get(5)?,
                    external_thread_id: r.get(6)?,
                    thread_epoch: r.get(7)?,
                    head_turn_id: r.get(8)?,
                    last_synced_seq: r.get(9)?,
                    updated_at_ms: r.get(10)?,
                })
            },
        )
        .optional()
        .map_err(|e| HarnessError::ValidationFailed {
            reason: format!("LINEAR_GATE_THREAD_QUERY_FAILED: {e}"),
        })?;

    let Some(rec) = row else {
        return Ok(LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::NoExistingThread,
            target_branch_epoch: active_epoch,
            delta_summary: build_deterministic_delta_summary(
                conn,
                tenant_id,
                session_id,
                active_epoch,
                None,
            ),
        });
    };
    if let (Some(expected_pid), Some(rec_pid)) = (
        scoped_project_id,
        rec.project_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    ) {
        if expected_pid != rec_pid {
            return Ok(LinearAncestorVerdict::MintFresh {
                reason: LinearDivergenceReason::NoExistingThread,
                target_branch_epoch: active_epoch,
                delta_summary: build_deterministic_delta_summary(
                    conn,
                    tenant_id,
                    session_id,
                    active_epoch,
                    None,
                ),
            });
        }
    }

    let Some(ext_id) = rec
        .external_thread_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return Ok(LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::MissingExternalThreadId,
            target_branch_epoch: active_epoch,
            delta_summary: build_deterministic_delta_summary(
                conn,
                tenant_id,
                session_id,
                active_epoch,
                None,
            ),
        });
    };

    if rec.thread_epoch != active_epoch {
        return Ok(LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::BranchEpochMismatch {
                thread_epoch: rec.thread_epoch,
                active_branch_epoch: active_epoch,
            },
            target_branch_epoch: active_epoch,
            delta_summary: build_deterministic_delta_summary(
                conn,
                tenant_id,
                session_id,
                active_epoch,
                None,
            ),
        });
    }

    if let Some(ref head_id) = rec.head_turn_id {
        let head_active: bool = conn
            .query_row(
                "SELECT 1 FROM session_turns
                 WHERE id = ?1 AND session_id = ?2 AND tenant_id = ?3
                   AND superseded_at_ms IS NULL AND branch_epoch <= ?4
                 LIMIT 1",
                params![head_id, session_id, tenant_id, active_epoch],
                |_| Ok(true),
            )
            .optional()
            .map_err(|e| HarnessError::ValidationFailed {
                reason: format!("LINEAR_GATE_HEAD_QUERY_FAILED: {e}"),
            })?
            .unwrap_or(false);
        if !head_active {
            return Ok(LinearAncestorVerdict::MintFresh {
                reason: LinearDivergenceReason::HeadTurnMissingOrSuperseded,
                target_branch_epoch: active_epoch,
                delta_summary: build_deterministic_delta_summary(
                    conn,
                    tenant_id,
                    session_id,
                    active_epoch,
                    None,
                ),
            });
        }
    } else {
        let has_assistant_turn: bool = conn
            .query_row(
                "SELECT 1 FROM session_turns
                 WHERE session_id = ?1 AND tenant_id = ?2
                   AND role = 'assistant' AND superseded_at_ms IS NULL AND branch_epoch <= ?3
                 LIMIT 1",
                params![session_id, tenant_id, active_epoch],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false);
        if has_assistant_turn {
            return Ok(LinearAncestorVerdict::MintFresh {
                reason: LinearDivergenceReason::HeadTurnMissingOrSuperseded,
                target_branch_epoch: active_epoch,
                delta_summary: build_deterministic_delta_summary(
                    conn,
                    tenant_id,
                    session_id,
                    active_epoch,
                    None,
                ),
            });
        }
    }

    let mut stmt = conn
        .prepare(
            "SELECT seq_no, role, provider_id
             FROM session_turns
             WHERE session_id = ?1
               AND tenant_id = ?2
               AND superseded_at_ms IS NULL
               AND branch_epoch = ?3
               AND seq_no > ?4
             ORDER BY seq_no ASC",
        )
        .map_err(|e| HarnessError::ValidationFailed {
            reason: format!("LINEAR_GATE_INTERLEAVE_PREP_FAILED: {e}"),
        })?;
    let later_rows = stmt
        .query_map(
            params![session_id, tenant_id, rec.thread_epoch, rec.last_synced_seq],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .map_err(|e| HarnessError::ValidationFailed {
            reason: format!("LINEAR_GATE_INTERLEAVE_QUERY_FAILED: {e}"),
        })?;
    for row_res in later_rows {
        let (seq_no, role, provider_opt) = row_res.map_err(|e| HarnessError::ValidationFailed {
            reason: format!("LINEAR_GATE_INTERLEAVE_ROW_FAILED: {e}"),
        })?;
        let prov_clean = provider_opt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let is_foreign_provider =
            prov_clean.is_some_and(|p| !p.eq_ignore_ascii_case(adapter_id.trim()));
        if role == "assistant" || is_foreign_provider {
            let foreign_provider_id = prov_clean.unwrap_or("unknown").to_string();
            return Ok(LinearAncestorVerdict::MintFresh {
                reason: LinearDivergenceReason::ForeignAdapterInterleaved {
                    foreign_provider_id,
                    foreign_seq_no: seq_no,
                },
                target_branch_epoch: active_epoch,
                delta_summary: build_deterministic_delta_summary(
                    conn,
                    tenant_id,
                    session_id,
                    active_epoch,
                    Some(rec.last_synced_seq),
                ),
            });
        }
    }

    Ok(LinearAncestorVerdict::Resume {
        external_thread_id: ext_id,
        thread_epoch: rec.thread_epoch,
        head_turn_id: rec.head_turn_id,
        last_synced_seq: rec.last_synced_seq,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn upsert_session_provider_thread_in_tx(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: Option<&str>,
    session_id: &str,
    adapter_id: &str,
    profile_key: &str,
    external_thread_id: Option<&str>,
    thread_epoch: i64,
    head_turn_id: Option<&str>,
    last_synced_seq: i64,
    updated_at_ms: i64,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO session_provider_threads (
            id, tenant_id, project_id, session_id, adapter_id, profile_key,
            external_thread_id, thread_epoch, head_turn_id, last_synced_seq, updated_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(tenant_id, session_id, adapter_id, profile_key) DO UPDATE SET
            project_id = COALESCE(excluded.project_id, session_provider_threads.project_id),
            external_thread_id = excluded.external_thread_id,
            thread_epoch = excluded.thread_epoch,
            head_turn_id = excluded.head_turn_id,
            last_synced_seq = excluded.last_synced_seq,
            updated_at_ms = excluded.updated_at_ms",
        params![
            Uuid::new_v4().to_string(),
            tenant_id,
            project_id,
            session_id,
            adapter_id,
            profile_key,
            external_thread_id,
            thread_epoch,
            head_turn_id,
            last_synced_seq,
            updated_at_ms,
        ],
    )?;
    Ok(())
}

/// Verifies at ReAct `round > 0` for `claude`/`codex` that `candidate_tid` still belongs to
/// `expected_epoch` and has not been invalidated by a concurrent `/rewind`.
#[allow(clippy::too_many_arguments)]
pub fn verify_cli_round_resume_valid(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    adapter_id: &str,
    profile_key: &str,
    candidate_tid: &str,
    expected_epoch: i64,
) -> bool {
    if bot_fleet::adapters::validate_external_thread_id(candidate_tid).is_none() {
        return false;
    }
    if project_id == "standalone" {
        return true;
    }
    let active_epoch: Option<i64> = conn
        .query_row(
            "SELECT active_branch_epoch FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![session_id, tenant_id, project_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    if active_epoch != Some(expected_epoch) {
        return false;
    }
    let thread_row: Option<(Option<String>, i64)> = conn
        .query_row(
            "SELECT external_thread_id, thread_epoch
             FROM session_provider_threads
             WHERE tenant_id = ?1 AND session_id = ?2 AND adapter_id = ?3 AND profile_key = ?4",
            params![tenant_id, session_id, adapter_id, profile_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten();
    match thread_row {
        Some((Some(db_tid), db_epoch)) => db_epoch == expected_epoch && db_tid == candidate_tid,
        Some((None, db_epoch)) => db_epoch == expected_epoch,
        None => true,
    }
}

#[allow(clippy::too_many_arguments)]
fn byos_slot_error_response(
    state: &DaemonAppState,
    err: SlotAcquireError,
    is_global_queue: bool,
    live_scope: &str,
    execution_id: &str,
    session_id: &str,
    project_id: &str,
    chosen_adapter: &str,
    model_id: Option<String>,
    skill_trace: Option<SkillTraceSummary>,
    non_vision_warning: Option<String>,
    request_id: String,
) -> Response {
    match err {
        SlotAcquireError::Cancelled => {
            let mut ev_done =
                build_live_stream_ev("turn.cancelled", execution_id, session_id, project_id);
            ev_done.duration_ms = Some(0);
            super::bot_fleet_stream::emit_live_event(live_scope, ev_done);
            ok_response(
                BotFleetExecuteData {
                    execution_id: execution_id.to_string(),
                    mode: "byos".to_string(),
                    adapter_id: Some(chosen_adapter.to_string()),
                    provider_id: None,
                    model_id,
                    normalized_content: "Stopped response as requested.".to_string(),
                    extracted_json: None,
                    ansi_sequences_stripped: 0,
                    json_blocks_extracted: 0,
                    svg_viewboxes_injected: 0,
                    cooldown_applied: false,
                    failover_providers: Vec::new(),
                    pgid_reaped: true,
                    timed_out: false,
                    duration_ms: 0,
                    executed_at: Utc::now().timestamp_millis(),
                    skill_trace,
                    react_trace: Vec::new(),
                    ui_events: Vec::new(),
                    preview_html: None,
                    non_vision_attachment_warning: non_vision_warning,
                },
                request_id,
            )
        }
        SlotAcquireError::TimedOut(waited_ms) => {
            if is_global_queue {
                record_daemon_crash_nonblocking(
                    state.registry.pool(),
                    "BOT_FLEET_CONCURRENCY_SATURATED",
                    &format!("BYOS global concurrency queue timed out after {waited_ms}ms"),
                    &format!("adapter={chosen_adapter}"),
                );
                let mut resp = error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "BYOS execution concurrency limit reached; retry shortly",
                    None,
                    Some(serde_json::json!({
                        "reason": "CONCURRENCY_SATURATED",
                        "maxConcurrent": MAX_CONCURRENT_BYOS_EXECUTIONS,
                        "waitedMs": waited_ms,
                    })),
                    request_id,
                );
                resp.headers_mut()
                    .insert("retry-after", "5".parse().expect("valid retry-after"));
                resp
            } else {
                record_daemon_crash_nonblocking(
                    state.registry.pool(),
                    "BYOS_ADAPTER_SERIAL_BUSY",
                    &format!("BYOS per-adapter semaphore queue timed out after {waited_ms}ms"),
                    &format!("adapter={chosen_adapter}"),
                );
                let mut resp = error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "BYOS local CLI adapter queue wait exceeded upper bound (concurrency=1 compliance guard); retry shortly",
                    Some("adapterId".to_string()),
                    Some(serde_json::json!({
                        "reason": "BYOS_ADAPTER_SERIAL_BUSY",
                        "adapterId": chosen_adapter,
                        "waitedMs": waited_ms,
                    })),
                    request_id,
                );
                resp.headers_mut()
                    .insert("retry-after", "3".parse().expect("valid retry-after"));
                resp
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute_byos_adapter(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    principal_role: String,
    capsule_id: Option<String>,
    execution_id: String,
    session_id: String,
    chosen_adapter: String,
    model_id: Option<String>,
    reasoning_effort: Option<String>,
    raw_user_prompt: String,
    prompt: String,
    phase: String,
    full_web_mode: bool,
    disable_react_tools: bool,
    persist_history: bool,
    timeout_ms: u64,
    skill_trace: Option<SkillTraceSummary>,
    extra: ByosExecutionExtra,
    request_id: String,
) -> Response {
    if let Some(prev_cancel) = state
        .active_bot_fleet_runs
        .cancel_session(tenant_id, &session_id)
    {
        let _ = tokio::time::timeout(
            std::time::Duration::from_millis(1200),
            prev_cancel.done_notify.notified(),
        )
        .await;
    }
    let (cancel_flag, child_pgid, _active_run_guard) =
        state
            .active_bot_fleet_runs
            .register(tenant_id, &session_id, &execution_id);

    let st_acct = state.clone();
    let tid_acct = tenant_id.to_string();
    let adapter_acct = chosen_adapter.clone();
    let initial_byos_account = tokio::task::spawn_blocking(move || {
        load_active_byos_account_for_adapter(&st_acct, &tid_acct, &adapter_acct)
    })
    .await
    .ok()
    .flatten();

    let mut sem_profile_key = initial_byos_account
        .as_ref()
        .map(|a| a.profile_key.clone())
        .unwrap_or_else(|| "default".to_string());
    let slot_wait_budget = std::time::Duration::from_millis(timeout_ms.clamp(15_000, 120_000));
    let adapter_sem = byos_per_adapter_semaphore(tenant_id, &sem_profile_key, &chosen_adapter);
    let mut _adapter_permit = Some(
        match acquire_byos_adapter_slot_with_sse(
            adapter_sem,
            &extra.live_scope,
            &execution_id,
            &session_id,
            project_id,
            &chosen_adapter,
            &sem_profile_key,
            &cancel_flag,
            slot_wait_budget,
            std::time::Duration::from_secs(2),
        )
        .await
        {
            Ok(p) => p,
            Err(err) => {
                return byos_slot_error_response(
                    state,
                    err,
                    false,
                    &extra.live_scope,
                    &execution_id,
                    &session_id,
                    project_id,
                    &chosen_adapter,
                    model_id,
                    skill_trace,
                    extra.non_vision_warning,
                    request_id,
                );
            }
        },
    );
    let mut _permit = match acquire_byos_adapter_slot_with_sse(
        byos_concurrency_semaphore(),
        &extra.live_scope,
        &execution_id,
        &session_id,
        project_id,
        &chosen_adapter,
        &sem_profile_key,
        &cancel_flag,
        slot_wait_budget,
        std::time::Duration::from_secs(2),
    )
    .await
    {
        Ok(p) => p,
        Err(err) => {
            return byos_slot_error_response(
                state,
                err,
                true,
                &extra.live_scope,
                &execution_id,
                &session_id,
                project_id,
                &chosen_adapter,
                model_id,
                skill_trace,
                extra.non_vision_warning,
                request_id,
            );
        }
    };

    struct ByosInferenceGuard(Arc<std::sync::atomic::AtomicUsize>);
    impl Drop for ByosInferenceGuard {
        fn drop(&mut self) {
            self.0.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        }
    }
    state
        .byos_active_inferences
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _byos_inf_guard = ByosInferenceGuard(Arc::clone(&state.byos_active_inferences));

    let st_acct2 = state.clone();
    let tid_acct2 = tenant_id.to_string();
    let adapter_acct2 = chosen_adapter.clone();
    let active_byos_account = tokio::task::spawn_blocking(move || {
        load_active_byos_account_for_adapter(&st_acct2, &tid_acct2, &adapter_acct2)
    })
    .await
    .ok()
    .flatten();
    let effective_profile_key = active_byos_account
        .as_ref()
        .map(|a| a.profile_key.clone())
        .unwrap_or_else(|| "default".to_string());
    if effective_profile_key != sem_profile_key {
        sem_profile_key = effective_profile_key;
        drop(_permit);
        drop(_adapter_permit.take());
        let new_adapter_sem =
            byos_per_adapter_semaphore(tenant_id, &sem_profile_key, &chosen_adapter);
        _adapter_permit = Some(
            match acquire_byos_adapter_slot_with_sse(
                new_adapter_sem,
                &extra.live_scope,
                &execution_id,
                &session_id,
                project_id,
                &chosen_adapter,
                &sem_profile_key,
                &cancel_flag,
                slot_wait_budget,
                std::time::Duration::from_secs(2),
            )
            .await
            {
                Ok(p) => p,
                Err(err) => {
                    return byos_slot_error_response(
                        state,
                        err,
                        false,
                        &extra.live_scope,
                        &execution_id,
                        &session_id,
                        project_id,
                        &chosen_adapter,
                        model_id,
                        skill_trace,
                        extra.non_vision_warning,
                        request_id,
                    );
                }
            },
        );
        _permit = match acquire_byos_adapter_slot_with_sse(
            byos_concurrency_semaphore(),
            &extra.live_scope,
            &execution_id,
            &session_id,
            project_id,
            &chosen_adapter,
            &sem_profile_key,
            &cancel_flag,
            slot_wait_budget,
            std::time::Duration::from_secs(2),
        )
        .await
        {
            Ok(p) => p,
            Err(err) => {
                return byos_slot_error_response(
                    state,
                    err,
                    true,
                    &extra.live_scope,
                    &execution_id,
                    &session_id,
                    project_id,
                    &chosen_adapter,
                    model_id,
                    skill_trace,
                    extra.non_vision_warning,
                    request_id,
                );
            }
        };
    }

    if let Some(ref acc) = active_byos_account {
        let now_ms = Utc::now().timestamp_millis();
        if let Some(until_ms) = acc.cooldown_until.filter(|u| *u > now_ms) {
            let retry_secs = ((until_ms - now_ms) / 1000).max(1);
            let mut resp = error_response(
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMIT",
                &format!(
                    "Active BYOS account '{}' ({}) is in 429 cooldown (ManualOnly); switch account manually or retry in {retry_secs}s",
                    acc.account_label, chosen_adapter
                ),
                Some("adapterId".to_string()),
                Some(serde_json::json!({
                    "reason": "BYOS_ACCOUNT_COOLDOWN",
                    "adapterId": chosen_adapter,
                    "accountId": acc.id,
                    "accountLabel": acc.account_label,
                    "cooldownUntil": until_ms,
                    "retryAfterSecs": retry_secs,
                })),
                request_id,
            );
            if let Ok(hv) = retry_secs.to_string().parse() {
                resp.headers_mut().insert("retry-after", hv);
            }
            return resp;
        }
    }

    let mut react_trace: Vec<ReactTraceStep> = Vec::new();
    let mut collected_ui_events: Vec<serde_json::Value> = Vec::new();
    let turn_nonce = extra.turn_nonce.clone();
    let mut active_prompt = prompt;
    let mut resumed_prompt = extra.resumed_base_prompt.clone();
    let enable_react = chosen_adapter != "echo-test" && !disable_react_tools;
    if chosen_adapter != "echo-test" {
        if project_id != "standalone" {
            let st_obs = state.clone();
            let tid_obs = tenant_id.to_string();
            let pid_obs = project_id.to_string();
            let cap_obs = capsule_id.clone();
            let sid_obs = session_id.clone();
            let ph_obs = phase.clone();
            if let Ok((obs_block, obs_step)) = tokio::task::spawn_blocking(move || {
                observe_project_state_and_specs(
                    &st_obs,
                    &tid_obs,
                    &pid_obs,
                    cap_obs.as_deref(),
                    Some(sid_obs.as_str()),
                    &ph_obs,
                )
            })
            .await
            {
                react_trace.push(obs_step);
                if !obs_block.is_empty() {
                    active_prompt.push_str(&obs_block);
                    resumed_prompt.push_str(&obs_block);
                }
            }
        }
        if !disable_react_tools {
            let contract = build_autonomous_react_contract(full_web_mode);
            active_prompt.push_str(contract);
            resumed_prompt.push_str(contract);
        }
    }

    let resolved_model_id: Option<String> = if chosen_adapter == "echo-test" {
        model_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|m| m.split_once(':').map(|(_, r)| r).unwrap_or(m).to_string())
    } else {
        let adapter_for_models = chosen_adapter.clone();
        let tid_for_models = tenant_id.to_string();
        let pk_for_models = active_byos_account.as_ref().map(|a| a.profile_key.clone());
        let cancel_for_models = Arc::clone(&cancel_flag);
        let discovery = tokio::task::spawn_blocking(move || {
            let _auth_guard =
                if let Some(home_dir) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
                    let lock_root = home_dir.join(".cowok-design/byos-auth-locks");
                    let profile_for_lock = pk_for_models.as_deref().unwrap_or("default");
                    match ByosAuthProfileLock::acquire_with_timeout(
                        &lock_root,
                        &adapter_for_models,
                        profile_for_lock,
                        std::time::Duration::from_secs(10),
                        Some(cancel_for_models.as_ref()),
                    ) {
                        Ok(g) => Some(g),
                        Err(e) => {
                            return Err(format!(
                                "LIVE_MODEL_DISCOVERY_FAILED({adapter_for_models}): {e}"
                            ));
                        }
                    }
                } else {
                    None
                };
            super::doctor_usage::discover_live_models_for_cli_with_profile(
                &adapter_for_models,
                Some(&tid_for_models),
                pk_for_models.as_deref(),
            )
        })
        .await;
        if cancel_flag.load(std::sync::atomic::Ordering::Acquire) {
            return byos_slot_error_response(
                state,
                SlotAcquireError::Cancelled,
                false,
                &extra.live_scope,
                &execution_id,
                &session_id,
                project_id,
                &chosen_adapter,
                model_id,
                skill_trace,
                extra.non_vision_warning,
                request_id,
            );
        }
        let live_models = match discovery {
            Ok(Ok(list)) if !list.is_empty() => list,
            Ok(Ok(_)) => {
                let reason = format!(
                    "LIVE_MODEL_DISCOVERY_FAILED({chosen_adapter}): CLI returned 0 live models"
                );
                return error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "NO_LIVE_MODELS_DISCOVERED",
                    &reason,
                    Some("modelId".to_string()),
                    Some(serde_json::json!({
                        "reason": "NO_LIVE_MODELS_DISCOVERED",
                        "adapterId": chosen_adapter,
                        "detail": reason,
                    })),
                    request_id,
                );
            }
            Ok(Err(reason)) => {
                return error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "NO_LIVE_MODELS_DISCOVERED",
                    &reason,
                    Some("modelId".to_string()),
                    Some(serde_json::json!({
                        "reason": "NO_LIVE_MODELS_DISCOVERED",
                        "adapterId": chosen_adapter,
                        "detail": reason,
                    })),
                    request_id,
                );
            }
            Err(join_err) => {
                let reason = format!("LIVE_MODEL_DISCOVERY_FAILED({chosen_adapter}): worker task panicked: {join_err}");
                return error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "NO_LIVE_MODELS_DISCOVERED",
                    &reason,
                    Some("modelId".to_string()),
                    Some(serde_json::json!({
                        "reason": "NO_LIVE_MODELS_DISCOVERED",
                        "adapterId": chosen_adapter,
                        "detail": reason,
                    })),
                    request_id,
                );
            }
        };
        let live_stripped: Vec<String> = live_models
            .iter()
            .map(|m| {
                m.id.split_once(':')
                    .map(|(_, r)| r)
                    .unwrap_or(&m.id)
                    .to_string()
            })
            .collect();
        if let Some(req_m) = model_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let needle = req_m
                .split_once(':')
                .map(|(_, r)| r)
                .unwrap_or(req_m)
                .trim();
            let matched = live_models.iter().find(|m| {
                let stripped = m.id.split_once(':').map(|(_, r)| r).unwrap_or(&m.id);
                stripped.eq_ignore_ascii_case(needle) || m.id.eq_ignore_ascii_case(req_m)
            });
            let Some(m_dto) = matched else {
                return error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "MODEL_NOT_AVAILABLE_IN_CLI",
                    &format!(
                        "Requested model '{req_m}' is not available in live BYOS CLI '{chosen_adapter}'. Live available models: [{}]",
                        live_stripped.join(", ")
                    ),
                    Some("modelId".to_string()),
                    Some(serde_json::json!({
                        "reason": "MODEL_NOT_AVAILABLE_IN_CLI",
                        "adapterId": chosen_adapter,
                        "requestedModel": req_m,
                        "availableModels": live_stripped,
                    })),
                    request_id,
                );
            };
            Some(
                m_dto
                    .id
                    .split_once(':')
                    .map(|(_, r)| r)
                    .unwrap_or(&m_dto.id)
                    .to_string(),
            )
        } else {
            let rec = live_models
                .iter()
                .find(|m| m.recommended)
                .unwrap_or(&live_models[0]);
            Some(
                rec.id
                    .split_once(':')
                    .map(|(_, r)| r)
                    .unwrap_or(&rec.id)
                    .to_string(),
            )
        }
    };

    let total_budget_ms = if chosen_adapter == "agy" {
        timeout_ms.max(480_000)
    } else {
        timeout_ms
    };
    let loop_start = std::time::Instant::now();
    let live_scope = extra.live_scope.clone();
    let max_rounds = if enable_react {
        super::bot_fleet_permissions::MAX_DYNAMIC_REACT_ROUNDS
    } else {
        1
    };
    let mut dynamic_budget =
        super::bot_fleet_permissions::DynamicReactBudget::new(total_budget_ms, max_rounds);
    let mut approved_once_tools: std::collections::HashSet<String> =
        std::collections::HashSet::new();
    let mut last_pgid_reaped = false;
    let mut last_timed_out = false;
    let mut was_cancelled = false;
    let mut forced_final_synthesis_used = false;
    let mut last_round_ran_tool = false;
    let mut last_tool_error_sig: Option<String> = None;
    let mut consecutive_tool_errors = 0u32;
    let mut stall_breaker_count = 0i64;
    let mut raw_text_owned = String::new();
    let mut verified_preview_html: Option<String> = None;

    let mut total_provider_input_tokens = 0i64;
    let mut total_provider_output_tokens = 0i64;
    let mut total_provider_cache_read_tokens = 0i64;
    let mut total_provider_cache_creation_tokens = 0i64;
    let mut executed_rounds_count = 0usize;
    let mut all_rounds_provider_actual = true;

    let active_profile_key_owned = active_byos_account
        .as_ref()
        .map(|acc| acc.profile_key.clone())
        .unwrap_or_else(|| "default".to_string());

    // Auth Plane (flock keyed by (adapter_id, profile_key)): resolve & validate profile env once
    // before inference, NEVER holding an exclusive auth lock across the long CLI subprocess.
    let auth_env_overrides: Vec<(String, String)> = {
        let tid_auth = tenant_id.to_string();
        let adapter_auth = chosen_adapter.clone();
        let profile_auth = active_profile_key_owned.clone();
        let cancel_auth = Arc::clone(&cancel_flag);
        match tokio::task::spawn_blocking(move || -> Result<Vec<(String, String)>, String> {
            let mut envs = Vec::new();
            let Some(home_dir) = std::env::var_os("HOME").map(std::path::PathBuf::from) else {
                return Ok(envs);
            };
            let lock_root = home_dir.join(".cowok-design/byos-auth-locks");
            let _auth_guard = ByosAuthProfileLock::acquire_with_timeout(
                &lock_root,
                &adapter_auth,
                &profile_auth,
                std::time::Duration::from_secs(10),
                Some(cancel_auth.as_ref()),
            )
            .map_err(|e| format!("Failed acquiring BYOS auth lock: {e}"))?;
            let normalized_tid = tid_auth.trim();
            let is_non_default_tenant =
                !normalized_tid.is_empty() && normalized_tid != "local-default";
            if is_non_default_tenant
                && profile_auth == "default"
                && matches!(adapter_auth.as_str(), "agy" | "claude" | "codex")
            {
                let tenant_home = bot_fleet::ensure_default_tenant_profile_dir(
                    &home_dir,
                    normalized_tid,
                    &adapter_auth,
                )
                .map_err(|e| format!("Failed isolating default tenant CLI directory: {e}"))?;
                let val = tenant_home.to_string_lossy().to_string();
                let env_k = match adapter_auth.as_str() {
                    "claude" => "CLAUDE_CONFIG_DIR",
                    "codex" => "CODEX_HOME",
                    _ => "HOME",
                };
                envs.push((env_k.to_string(), val.clone()));
                envs.push(("HOME".to_string(), val));
            } else if let Ok(Some((env_k, env_v))) =
                bot_fleet::runtime_profile_env_override_for_tenant(
                    &home_dir,
                    &tid_auth,
                    &adapter_auth,
                    &profile_auth,
                )
            {
                envs.push((env_k.to_string(), env_v));
            }
            Ok(envs)
        })
        .await
        {
            Ok(Ok(envs)) => envs,
            Ok(Err(msg)) => {
                return error_response(
                    StatusCode::FORBIDDEN,
                    "BYOS_PROFILE_ISOLATION_FAILED",
                    &msg,
                    Some("tenantId".to_string()),
                    None,
                    request_id,
                );
            }
            Err(join_err) => {
                return error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    &format!("Auth plane worker panicked: {join_err}"),
                    None,
                    None,
                    request_id,
                );
            }
        }
    };

    // Transcript Plane (Linear-Ancestor Gate before any --resume)
    let linear_verdict = if chosen_adapter != "echo-test" && project_id != "standalone" {
        let st_lg = state.clone();
        let tid_lg = tenant_id.to_string();
        let pid_lg = project_id.to_string();
        let sid_lg = session_id.clone();
        let adapter_lg = chosen_adapter.clone();
        let profile_lg = active_profile_key_owned.clone();
        tokio::task::spawn_blocking(move || {
            let Ok(conn) = st_lg.registry.pool().connection() else {
                return LinearAncestorVerdict::MintFresh {
                    reason: LinearDivergenceReason::NoExistingThread,
                    target_branch_epoch: 1,
                    delta_summary: None,
                };
            };
            evaluate_linear_ancestor_gate_scoped(
                &conn,
                &tid_lg,
                Some(&pid_lg),
                &sid_lg,
                &adapter_lg,
                &profile_lg,
            )
            .unwrap_or(LinearAncestorVerdict::MintFresh {
                reason: LinearDivergenceReason::NoExistingThread,
                target_branch_epoch: 1,
                delta_summary: None,
            })
        })
        .await
        .unwrap_or(LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::NoExistingThread,
            target_branch_epoch: 1,
            delta_summary: None,
        })
    } else {
        LinearAncestorVerdict::MintFresh {
            reason: LinearDivergenceReason::NoExistingThread,
            target_branch_epoch: 1,
            delta_summary: None,
        }
    };

    let (mut persisted_resume_thread_id, target_thread_epoch, mut minted_claude_session_id) =
        match linear_verdict {
            LinearAncestorVerdict::Resume {
                external_thread_id,
                thread_epoch,
                ..
            } => (Some(external_thread_id), thread_epoch, None),
            LinearAncestorVerdict::MintFresh {
                target_branch_epoch,
                delta_summary,
                ..
            } => {
                if let Some(delta) = delta_summary {
                    if !active_prompt.contains("[LINEAR_ANCESTOR_DELTA_BRIDGE]") {
                        active_prompt.push_str("\n\n");
                        active_prompt.push_str(&delta);
                    }
                }
                let fresh_claude_sid =
                    (chosen_adapter == "claude").then(|| Uuid::new_v4().to_string());
                (None, target_branch_epoch, fresh_claude_sid)
            }
        };

    let mut agy_conversation_id: Option<String> = if chosen_adapter == "agy" {
        persisted_resume_thread_id.clone()
    } else {
        None
    };
    let mut active_external_thread_id: Option<String> = persisted_resume_thread_id
        .clone()
        .or_else(|| minted_claude_session_id.clone());
    let mut agy_pending_delta_prompt: Option<String> =
        if chosen_adapter == "agy" && persisted_resume_thread_id.is_some() {
            Some(resumed_prompt.clone())
        } else {
            None
        };
    let mut cli_pending_delta_prompt: Option<String> = None;
    let mut agy_resume_disabled = false;
    let mut cli_resume_disabled = false;

    'round_loop: for round in 0..max_rounds {
        if cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
            was_cancelled = true;
            last_pgid_reaped = true;
            break 'round_loop;
        }
        let elapsed_ms = loop_start.elapsed().as_millis() as u64;
        let remaining_ms = total_budget_ms.saturating_sub(elapsed_ms);
        let mut is_forced_final_round = false;
        if round > 0 {
            if !forced_final_synthesis_used
                && last_round_ran_tool
                && (5_000..=FINAL_SYNTHESIS_RESERVE_MS + 20_000).contains(&remaining_ms)
            {
                forced_final_synthesis_used = true;
                is_forced_final_round = true;
                let final_directive = "[FINAL_SYNTHESIS_REQUIRED] Do NOT emit any ```tool_call``` block. Summarize clearly in the user's language: (1) exactly which specs, userflow nodes, or screens were saved/updated in this turn, (2) which waves or tasks remain next, and (3) one clear next prompt the user can reply with to continue.";
                active_prompt.push_str("\n\n");
                active_prompt.push_str(final_directive);
                agy_pending_delta_prompt = Some(final_directive.to_string());
                cli_pending_delta_prompt = Some(match cli_pending_delta_prompt {
                    Some(prev) => format!("{prev}\n\n{final_directive}"),
                    None => final_directive.to_string(),
                });
            } else if remaining_ms < 5_000
                || (remaining_ms <= FINAL_SYNTHESIS_RESERVE_MS && !last_round_ran_tool)
            {
                break;
            }
        }
        last_round_ran_tool = false;
        let round_timeout = if is_forced_final_round {
            remaining_ms
        } else if round == 0 {
            timeout_ms.min(total_budget_ms)
        } else {
            remaining_ms
                .saturating_sub(FINAL_SYNTHESIS_RESERVE_MS)
                .max(5_000)
                .min(remaining_ms)
        };

        let mut try_resume = chosen_adapter == "agy"
            && !agy_resume_disabled
            && agy_conversation_id.is_some()
            && agy_pending_delta_prompt.is_some();
        let mut agy_denied_retry_tools: Option<Vec<String>> = None;

        let (output, parsed_agy_response, agy_err, parsed_cli_structured) = loop {
            let resume_cid = if try_resume {
                agy_conversation_id.clone()
            } else {
                None
            };
            let round_cli_resume_id = if chosen_adapter != "agy" && !cli_resume_disabled {
                if round == 0 {
                    persisted_resume_thread_id.clone()
                } else if matches!(chosen_adapter.as_str(), "claude" | "codex")
                    && cli_pending_delta_prompt.is_some()
                {
                    if let Some(ref tid) = active_external_thread_id {
                        let st_v = state.clone();
                        let tid_v = tenant_id.to_string();
                        let pid_v = project_id.to_string();
                        let sid_v = session_id.clone();
                        let ad_v = chosen_adapter.clone();
                        let pk_v = active_profile_key_owned.clone();
                        let cand_v = tid.clone();
                        let valid = tokio::task::spawn_blocking(move || {
                            let Ok(conn) = st_v.registry.pool().connection() else {
                                return false;
                            };
                            verify_cli_round_resume_valid(
                                &conn,
                                &tid_v,
                                &pid_v,
                                &sid_v,
                                &ad_v,
                                &pk_v,
                                &cand_v,
                                target_thread_epoch,
                            )
                        })
                        .await
                        .unwrap_or(false);
                        if valid {
                            Some(tid.clone())
                        } else {
                            cli_resume_disabled = true;
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };
            let transport_prompt = if chosen_adapter == "agy" {
                if let Some(ref denied_tools) = agy_denied_retry_tools {
                    wrap_agy_stream_json_no_tool_retry(
                        &active_prompt,
                        denied_tools,
                        disable_react_tools || is_forced_final_round,
                    )
                } else if resume_cid.is_some() {
                    wrap_agy_stream_json_delta(
                        agy_pending_delta_prompt
                            .as_deref()
                            .unwrap_or(&active_prompt),
                    )
                } else {
                    wrap_agy_stream_json_prompt(
                        &active_prompt,
                        disable_react_tools || is_forced_final_round,
                    )
                }
            } else if round_cli_resume_id.is_some() {
                if round == 0 {
                    resumed_prompt.clone()
                } else {
                    cli_pending_delta_prompt
                        .clone()
                        .unwrap_or_else(|| active_prompt.clone())
                }
            } else {
                active_prompt.clone()
            };

            let mut spec = match CliAdapterRegistry::build_sandbox_spec(
                &chosen_adapter,
                transport_prompt,
                resolved_model_id.as_deref(),
                round_timeout,
                None,
            ) {
                Ok(s) => s,
                Err(BotFleetError::InvalidModelId(msg)) => {
                    return error_response(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        "INVALID_REQUEST",
                        &msg,
                        Some("modelId".to_string()),
                        None,
                        request_id,
                    );
                }
                Err(e) => {
                    return error_response(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        "INVALID_REQUEST",
                        &e.to_string(),
                        Some("adapterId".to_string()),
                        Some(
                            serde_json::json!({ "reason": "BINARY_NOT_INSTALLED", "adapterId": chosen_adapter }),
                        ),
                        request_id,
                    );
                }
            };
            if let Some(ref cid) = resume_cid {
                let _ = apply_resume_args_to_spec(&mut spec, &chosen_adapter, cid);
            } else if let Some(ref tid) = round_cli_resume_id {
                let _ = apply_resume_args_to_spec(&mut spec, &chosen_adapter, tid);
            } else if round == 0 {
                if let Some(ref fresh_sid) = minted_claude_session_id {
                    let _ =
                        apply_session_id_arg_if_supported(&mut spec, &chosen_adapter, fresh_sid);
                }
            }

            // Forward explicit reasoning effort using each official CLI's native documented flags
            if let Some(eff_raw) = reasoning_effort
                .as_deref()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty() && s != "auto" && s != "default")
            {
                match chosen_adapter.as_str() {
                    "claude"
                        if matches!(
                            eff_raw.as_str(),
                            "low" | "medium" | "high" | "xhigh" | "max"
                        ) =>
                    {
                        spec.args.push("--effort".to_string());
                        spec.args.push(eff_raw);
                    }
                    "agy"
                        if matches!(
                            eff_raw.as_str(),
                            "low" | "medium" | "high" | "xhigh" | "max"
                        ) =>
                    {
                        let model_lower = resolved_model_id
                            .as_deref()
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        let already_has_effort = model_lower.ends_with("-low")
                            || model_lower.ends_with("-medium")
                            || model_lower.ends_with("-high")
                            || model_lower.ends_with("-xhigh")
                            || model_lower.contains("orchestrator");
                        if !already_has_effort {
                            spec.args.push("--effort".to_string());
                            spec.args.push(eff_raw);
                        }
                    }
                    "codex"
                        if matches!(
                            eff_raw.as_str(),
                            "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
                        ) =>
                    {
                        spec.args.push("-c".to_string());
                        spec.args
                            .push(format!("model_reasoning_effort=\"{eff_raw}\""));
                    }
                    _ => {}
                }
            }

            if chosen_adapter == "agy" {
                if let Some((flag, val)) = super::web_research::build_agy_web_search_settings_arg(
                    extra.web_research_enabled && extra.agy_allow_web_search,
                ) {
                    spec.args.push(flag.to_string());
                    spec.args.push(val.to_string());
                }
            }

            if let Some(ref acc) = active_byos_account {
                spec.extra_env.push((
                    "COWOK_BYOS_ACCOUNT_ID".to_string(),
                    Zeroizing::new(acc.id.clone()),
                ));
                spec.extra_env.push((
                    "COWOK_BYOS_ACCOUNT_LABEL".to_string(),
                    Zeroizing::new(acc.account_label.clone()),
                ));
                spec.extra_env.push((
                    "COWOK_BYOS_PROFILE_KEY".to_string(),
                    Zeroizing::new(acc.profile_key.clone()),
                ));
                spec.extra_env.push((
                    "COWOK_BYOS_ISOLATION_MODE".to_string(),
                    Zeroizing::new(acc.profile_isolation_mode.clone()),
                ));
                if acc.credential_ref.trim().starts_with("cli://") {
                    spec.extra_env.push((
                        "COWOK_BYOS_CREDENTIAL_REF".to_string(),
                        Zeroizing::new(acc.credential_ref.clone()),
                    ));
                }
            }
            for (env_k, env_v) in &auth_env_overrides {
                spec.extra_env
                    .push((env_k.clone(), Zeroizing::new(env_v.clone())));
            }

            let round_session_id = if round == 0 {
                session_id.clone()
            } else if resume_cid.is_some() || round_cli_resume_id.is_some() {
                format!("{session_id}-r{round}-res")
            } else {
                format!("{session_id}-r{round}")
            };
            let exec_res = PgidProcessSupervisor::execute_ephemeral_cancellable(
                round_session_id,
                spec,
                Some(std::sync::Arc::clone(&cancel_flag)),
                Some(std::sync::Arc::clone(&child_pgid)),
            )
            .await;
            child_pgid.store(0, std::sync::atomic::Ordering::SeqCst);
            let output = match exec_res {
                Ok(out) => out,
                Err(e) => {
                    if cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
                        was_cancelled = true;
                        last_pgid_reaped = true;
                        break 'round_loop;
                    }
                    if resume_cid.is_some() {
                        agy_resume_disabled = true;
                        agy_conversation_id = None;
                        try_resume = false;
                        continue;
                    }
                    if round_cli_resume_id.is_some() {
                        cli_resume_disabled = true;
                        persisted_resume_thread_id = None;
                        minted_claude_session_id =
                            (chosen_adapter == "claude").then(|| Uuid::new_v4().to_string());
                        active_external_thread_id = minted_claude_session_id.clone();
                        continue;
                    }
                    if round > 0 && !raw_text_owned.is_empty() {
                        break 'round_loop;
                    }
                    return error_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "INTERNAL_ERROR",
                        &e.to_string(),
                        None,
                        None,
                        request_id,
                    );
                }
            };
            if cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
                was_cancelled = true;
                last_pgid_reaped = output.pgid_reaped;
                break 'round_loop;
            }

            if chosen_adapter == "agy" {
                if let Some(cid) = extract_agy_conversation_id(&output.stdout) {
                    agy_conversation_id = Some(cid.clone());
                    active_external_thread_id = Some(cid);
                }
            }
            let (parsed_agy_response, agy_err) = if chosen_adapter == "agy" {
                parse_agy_stream_json_output(&output.stdout)
            } else {
                (None, None)
            };
            let parsed_cli_structured = if chosen_adapter != "agy" {
                Some(parse_cli_structured_output(&chosen_adapter, &output.stdout))
            } else {
                None
            };

            let resume_non_429_failed = resume_cid.is_some()
                && !output.timed_out
                && parsed_agy_response.is_none()
                && !agy_err.as_deref().is_some_and(is_rate_limit_error_text);
            if resume_non_429_failed {
                react_trace.push(ReactTraceStep {
                    step: (react_trace.len() as u8).saturating_add(1),
                    phase: "verify".to_string(),
                    tool_name: Some("byos_agy_resume".to_string()),
                    summary: "agy --resume failed; falling back cleanly to full-context turn"
                        .to_string(),
                    duration_ms: output.duration_ms,
                });
                agy_resume_disabled = true;
                agy_conversation_id = None;
                persisted_resume_thread_id = None;
                active_external_thread_id = None;
                try_resume = false;
                continue;
            }

            if chosen_adapter == "agy"
                && !output.timed_out
                && parsed_agy_response.is_none()
                && agy_denied_retry_tools.is_none()
                && !agy_err.as_deref().is_some_and(is_rate_limit_error_text)
                && !is_rate_limit_error_text(&output.stderr)
            {
                let denied_tools = extract_agy_denied_tools(&output.stdout);
                if !denied_tools.is_empty() {
                    react_trace.push(ReactTraceStep {
                        step: (react_trace.len() as u8).saturating_add(1),
                        phase: "verify".to_string(),
                        tool_name: Some("byos_agy_denied_retry".to_string()),
                        summary: format!(
                            "agy soft-denied native host tool(s) [{}]; retrying once without native tools",
                            denied_tools.join(", ")
                        ),
                        duration_ms: output.duration_ms,
                    });
                    agy_conversation_id = None;
                    active_external_thread_id = None;
                    try_resume = false;
                    agy_denied_retry_tools = Some(denied_tools);
                    continue;
                }
            }

            let cli_resume_non_429_failed = round_cli_resume_id.is_some()
                && !output.timed_out
                && (output.exit_code.is_some_and(|c| c != 0)
                    || parsed_cli_structured
                        .as_ref()
                        .is_none_or(|p| p.assistant_text.is_none()))
                && !parsed_cli_structured
                    .as_ref()
                    .and_then(|p| p.error_message.as_deref())
                    .is_some_and(is_rate_limit_error_text)
                && !is_rate_limit_error_text(&output.stderr);
            if cli_resume_non_429_failed {
                react_trace.push(ReactTraceStep {
                    step: (react_trace.len() as u8).saturating_add(1),
                    phase: "verify".to_string(),
                    tool_name: Some("byos_cli_resume".to_string()),
                    summary: format!(
                        "{chosen_adapter} --resume failed; falling back cleanly to fresh thread"
                    ),
                    duration_ms: output.duration_ms,
                });
                cli_resume_disabled = true;
                persisted_resume_thread_id = None;
                minted_claude_session_id =
                    (chosen_adapter == "claude").then(|| Uuid::new_v4().to_string());
                active_external_thread_id = minted_claude_session_id.clone();
                continue;
            }
            break (output, parsed_agy_response, agy_err, parsed_cli_structured);
        };

        executed_rounds_count += 1;
        if chosen_adapter == "agy" {
            let agy_usage_opt =
                if agy_err.is_none() && !output.timed_out && output.exit_code == Some(0) {
                    extract_agy_stream_json_usage(&output.stdout)
                } else {
                    None
                };
            if let Some(usage) = agy_usage_opt {
                total_provider_input_tokens =
                    total_provider_input_tokens.saturating_add(usage.input_tokens);
                total_provider_output_tokens =
                    total_provider_output_tokens.saturating_add(usage.output_tokens);
                total_provider_cache_read_tokens =
                    total_provider_cache_read_tokens.saturating_add(usage.cache_read_tokens);
                total_provider_cache_creation_tokens = total_provider_cache_creation_tokens
                    .saturating_add(usage.cache_creation_tokens);
            } else {
                all_rounds_provider_actual = false;
            }
        } else if let Some(ref parsed_cli) = parsed_cli_structured {
            if let Some(ref ext_tid) = parsed_cli.external_thread_id {
                active_external_thread_id = Some(ext_tid.clone());
            }
            let round_has_valid_usage = parsed_cli.telemetry_source == "provider_actual"
                && parsed_cli.usage.is_some()
                && parsed_cli.error_message.is_none()
                && !output.timed_out
                && output.exit_code.unwrap_or(0) == 0;
            if round_has_valid_usage {
                if let Some(ref usage) = parsed_cli.usage {
                    total_provider_input_tokens =
                        total_provider_input_tokens.saturating_add(usage.input_tokens);
                    total_provider_output_tokens =
                        total_provider_output_tokens.saturating_add(usage.output_tokens);
                    total_provider_cache_read_tokens =
                        total_provider_cache_read_tokens.saturating_add(usage.cache_read_tokens);
                    total_provider_cache_creation_tokens = total_provider_cache_creation_tokens
                        .saturating_add(usage.cache_creation_tokens);
                }
            } else {
                all_rounds_provider_actual = false;
            }
            if let Some(ref err_detail) = parsed_cli.error_message {
                if parsed_cli.assistant_text.is_none() {
                    if is_rate_limit_error_text(err_detail) {
                        let st_cd = state.clone();
                        let tid_cd = tenant_id.to_string();
                        let pid_cd = chosen_adapter.clone();
                        let until_ms = tokio::task::spawn_blocking(move || {
                            persist_byos_account_rate_limit(
                                &st_cd, &tid_cd, &pid_cd, 60, "HTTP_429",
                            )
                        })
                        .await
                        .unwrap_or_else(|_| Utc::now().timestamp_millis() + 60_000);
                        let mut resp = error_response(
                            StatusCode::TOO_MANY_REQUESTS,
                            "RATE_LIMIT",
                            err_detail,
                            Some("adapterId".to_string()),
                            Some(serde_json::json!({
                                "reason": "BYOS_CLI_429_COOLDOWN",
                                "adapterId": chosen_adapter,
                                "cooldownUntil": until_ms,
                                "retryAfterSecs": 60,
                                "switchPolicy": "manual_only",
                            })),
                            request_id,
                        );
                        resp.headers_mut()
                            .insert("retry-after", "60".parse().expect("valid retry-after"));
                        return resp;
                    }
                    if round > 0 && !raw_text_owned.is_empty() {
                        react_trace.push(ReactTraceStep {
                            step: (react_trace.len() as u8).saturating_add(1),
                            phase: "verify".to_string(),
                            tool_name: Some(chosen_adapter.clone()),
                            summary: format!(
                                "Round {} errored: {}",
                                round + 1,
                                err_detail.chars().take(180).collect::<String>()
                            ),
                            duration_ms: output.duration_ms,
                        });
                        break;
                    }
                    return error_response(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "UPSTREAM_PROVIDER_ERROR",
                        err_detail,
                        Some("adapterId".to_string()),
                        Some(serde_json::json!({
                            "reason": "BYOS_CLI_ERROR",
                            "adapterId": chosen_adapter,
                            "exitCode": output.exit_code,
                            "durationMs": output.duration_ms,
                            "skillTrace": skill_trace,
                        })),
                        request_id,
                    );
                }
            }
        } else {
            all_rounds_provider_actual = false;
        }

        if chosen_adapter == "agy" && output.timed_out && parsed_agy_response.is_none() {
            if round > 0
                && (!raw_text_owned.is_empty()
                    || !react_trace.is_empty()
                    || !collected_ui_events.is_empty())
            {
                last_timed_out = true;
                last_pgid_reaped = output.pgid_reaped;
                react_trace.push(ReactTraceStep {
                    step: (react_trace.len() as u8).saturating_add(1),
                    phase: "verify".to_string(),
                    tool_name: Some("byos_agy".to_string()),
                    summary: format!(
                        "Round {} timed out after {}ms; returning completed tool actions and partial synthesis",
                        round + 1,
                        output.duration_ms
                    ),
                    duration_ms: output.duration_ms,
                });
                break 'round_loop;
            }
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BYOS_AGY_TIMEOUT",
                "agy CLI timed out without assistant response",
                &format!("durationMs={}, phase={phase}", output.duration_ms),
            );
            emit_bot_fleet_v39_telemetry(
                state,
                BotFleetTelemetryParams {
                    tenant_id,
                    project_id,
                    session_id: &session_id,
                    portal_key: &extra.portal_key,
                    adapter_kind: &chosen_adapter,
                    model_family: resolved_model_id.as_deref().unwrap_or("agy"),
                    prompt_text: &active_prompt,
                    output_text: "",
                    skill_trace: skill_trace.as_ref(),
                    react_trace: &react_trace,
                    cached_tokens: 0,
                    provider_input_tokens: 0,
                    provider_output_tokens: 0,
                    provider_cache_creation_tokens: 0,
                    telemetry_source: "unmeasured_cli",
                    stall_breaker_count,
                    latency_ms: output.duration_ms as i64,
                    had_drift: true,
                    is_stateless_cli_probe: true,
                },
            );
            return build_agy_timeout_error_response(
                &chosen_adapter,
                output.duration_ms,
                output.pgid_reaped,
                agy_conversation_id.as_deref(),
                skill_trace.as_ref(),
                request_id,
            );
        }
        if let Some(err_detail) = agy_err {
            if parsed_agy_response.is_none() {
                if is_rate_limit_error_text(&err_detail) {
                    let st_cd = state.clone();
                    let tid_cd = tenant_id.to_string();
                    let pid_cd = chosen_adapter.clone();
                    let until_ms = tokio::task::spawn_blocking(move || {
                        persist_byos_account_rate_limit(&st_cd, &tid_cd, &pid_cd, 60, "HTTP_429")
                    })
                    .await
                    .unwrap_or_else(|_| Utc::now().timestamp_millis() + 60_000);
                    let mut resp = error_response(
                        StatusCode::TOO_MANY_REQUESTS,
                        "RATE_LIMIT",
                        &err_detail,
                        Some("adapterId".to_string()),
                        Some(serde_json::json!({
                            "reason": "BYOS_CLI_429_COOLDOWN",
                            "adapterId": chosen_adapter,
                            "cooldownUntil": until_ms,
                            "retryAfterSecs": 60,
                            "switchPolicy": "manual_only",
                        })),
                        request_id,
                    );
                    resp.headers_mut()
                        .insert("retry-after", "60".parse().expect("valid retry-after"));
                    return resp;
                }
                if round > 0 && !raw_text_owned.is_empty() {
                    react_trace.push(ReactTraceStep {
                        step: (react_trace.len() as u8).saturating_add(1),
                        phase: "verify".to_string(),
                        tool_name: Some("byos_agy".to_string()),
                        summary: format!(
                            "Round {} errored: {}",
                            round + 1,
                            err_detail.chars().take(180).collect::<String>()
                        ),
                        duration_ms: output.duration_ms,
                    });
                    break;
                }
                return error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "UPSTREAM_PROVIDER_ERROR",
                    &err_detail,
                    Some("adapterId".to_string()),
                    Some(serde_json::json!({
                        "reason": "BYOS_CLI_ERROR",
                        "adapterId": chosen_adapter,
                        "exitCode": output.exit_code,
                        "durationMs": output.duration_ms,
                        "skillTrace": skill_trace,
                    })),
                    request_id,
                );
            }
        }

        if chosen_adapter == "agy" && parsed_agy_response.is_none() {
            if round > 0 && !raw_text_owned.is_empty() {
                react_trace.push(ReactTraceStep {
                    step: (react_trace.len() as u8).saturating_add(1),
                    phase: "verify".to_string(),
                    tool_name: Some("byos_agy".to_string()),
                    summary: format!(
                        "Round {} returned no assistant response in NDJSON output",
                        round + 1
                    ),
                    duration_ms: output.duration_ms,
                });
                break;
            }
            if is_rate_limit_error_text(&output.stderr) || is_rate_limit_error_text(&output.stdout)
            {
                let st_cd = state.clone();
                let tid_cd = tenant_id.to_string();
                let pid_cd = chosen_adapter.clone();
                let until_ms = tokio::task::spawn_blocking(move || {
                    persist_byos_account_rate_limit(&st_cd, &tid_cd, &pid_cd, 60, "HTTP_429")
                })
                .await
                .unwrap_or_else(|_| Utc::now().timestamp_millis() + 60_000);
                let mut resp = error_response(
                    StatusCode::TOO_MANY_REQUESTS,
                    "RATE_LIMIT",
                    "BYOS CLI adapter 'agy' reported rate limit / quota exhaustion",
                    Some("adapterId".to_string()),
                    Some(serde_json::json!({
                        "reason": "BYOS_CLI_429_COOLDOWN",
                        "adapterId": chosen_adapter,
                        "cooldownUntil": until_ms,
                        "retryAfterSecs": 60,
                        "switchPolicy": "manual_only",
                    })),
                    request_id,
                );
                resp.headers_mut()
                    .insert("retry-after", "60".parse().expect("valid retry-after"));
                return resp;
            }
            let denied_tools = extract_agy_denied_tools(&output.stdout);
            let stderr_excerpt: String = output
                .stderr
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .rev()
                .take(3)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" | ")
                .chars()
                .take(480)
                .collect();
            let stdout_tail: String = output
                .stdout
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty() && !l.starts_with('{'))
                .rev()
                .take(3)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" | ")
                .chars()
                .take(480)
                .collect();
            let detail_msg = if !denied_tools.is_empty() {
                format!(
                    "BYOS CLI adapter 'agy' could not finish because headless mode auto-denied native tool(s) [{}]. Please rephrase without requiring live host web/file tools, or configure a workspace MCP tool.",
                    denied_tools.join(", ")
                )
            } else if !stderr_excerpt.is_empty() {
                format!(
                    "BYOS CLI adapter 'agy' returned no assistant response before exiting (exit={:?}): {stderr_excerpt}",
                    output.exit_code
                )
            } else if !stdout_tail.is_empty() {
                format!(
                    "BYOS CLI adapter 'agy' returned no assistant response before exiting (exit={:?}): {stdout_tail}",
                    output.exit_code
                )
            } else {
                format!(
                    "BYOS CLI adapter 'agy' returned no assistant response before exiting (exit={:?})",
                    output.exit_code
                )
            };
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "UPSTREAM_PROVIDER_ERROR",
                &detail_msg,
                Some("adapterId".to_string()),
                Some(serde_json::json!({
                    "reason": if denied_tools.is_empty() {
                        "BYOS_CLI_EMPTY_RESPONSE"
                    } else {
                        "BYOS_CLI_TOOL_PERMISSION_DENIED"
                    },
                    "adapterId": chosen_adapter,
                    "exitCode": output.exit_code,
                    "durationMs": output.duration_ms,
                    "conversationId": agy_conversation_id,
                    "deniedTools": (!denied_tools.is_empty()).then_some(denied_tools),
                    "stderrExcerpt": (!stderr_excerpt.is_empty()).then_some(stderr_excerpt),
                    "stdoutTail": (!stdout_tail.is_empty()).then_some(stdout_tail),
                    "skillTrace": skill_trace,
                })),
                request_id,
            );
        }

        let round_text = parsed_agy_response
            .or_else(|| parsed_cli_structured.and_then(|p| p.assistant_text))
            .unwrap_or_else(|| {
                if output.stdout.trim().is_empty() {
                    output.stderr.clone()
                } else {
                    output.stdout.clone()
                }
            });
        let norm_round = PostExecutionNormalizer::normalize(&round_text);
        if !output.timed_out
            && output.exit_code.is_some_and(|code| code != 0)
            && output.stdout.trim().is_empty()
        {
            if is_rate_limit_error_text(&norm_round.normalized_content)
                || is_rate_limit_error_text(&output.stderr)
            {
                let st_cd = state.clone();
                let tid_cd = tenant_id.to_string();
                let pid_cd = chosen_adapter.clone();
                let until_ms = tokio::task::spawn_blocking(move || {
                    persist_byos_account_rate_limit(&st_cd, &tid_cd, &pid_cd, 60, "HTTP_429")
                })
                .await
                .unwrap_or_else(|_| Utc::now().timestamp_millis() + 60_000);
                let mut resp = error_response(
                    StatusCode::TOO_MANY_REQUESTS,
                    "RATE_LIMIT",
                    &norm_round
                        .normalized_content
                        .chars()
                        .take(480)
                        .collect::<String>(),
                    Some("adapterId".to_string()),
                    Some(serde_json::json!({
                        "reason": "BYOS_CLI_429_COOLDOWN",
                        "adapterId": chosen_adapter,
                        "cooldownUntil": until_ms,
                        "retryAfterSecs": 60,
                        "switchPolicy": "manual_only",
                    })),
                    request_id,
                );
                resp.headers_mut()
                    .insert("retry-after", "60".parse().expect("valid retry-after"));
                return resp;
            }
            if round > 0 && !raw_text_owned.is_empty() {
                react_trace.push(ReactTraceStep {
                    step: (react_trace.len() as u8).saturating_add(1),
                    phase: "verify".to_string(),
                    tool_name: Some(chosen_adapter.clone()),
                    summary: format!(
                        "Round {} exited with code {} and empty stdout",
                        round + 1,
                        output.exit_code.unwrap_or(-1)
                    ),
                    duration_ms: output.duration_ms,
                });
                break;
            }
            let detail = if norm_round.normalized_content.trim().is_empty() {
                format!(
                    "BYOS CLI adapter '{chosen_adapter}' exited with code {}",
                    output.exit_code.unwrap_or(-1)
                )
            } else {
                norm_round
                    .normalized_content
                    .chars()
                    .take(480)
                    .collect::<String>()
            };
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "UPSTREAM_PROVIDER_ERROR",
                &detail,
                Some("adapterId".to_string()),
                Some(serde_json::json!({
                    "reason": "BYOS_CLI_ERROR",
                    "adapterId": chosen_adapter,
                    "exitCode": output.exit_code,
                    "durationMs": output.duration_ms,
                    "skillTrace": skill_trace,
                })),
                request_id,
            );
        }

        raw_text_owned = round_text.clone();
        last_pgid_reaped = output.pgid_reaped;
        last_timed_out = output.timed_out;

        if enable_react
            && !is_forced_final_round
            && dynamic_budget.can_continue_round(round)
            && round + 1 < max_rounds
        {
            let calls = super::bot_fleet_permissions::extract_react_tool_calls(&round_text);
            if !calls.is_empty() {
                let mut hit_stall = false;
                for (t, a) in &calls {
                    if dynamic_budget.record_call_and_check_stall(t, a) {
                        hit_stall = true;
                        break;
                    }
                }
                if hit_stall {
                    stall_breaker_count = stall_breaker_count.saturating_add(1);
                    react_trace.push(ReactTraceStep {
                        step: (react_trace.len() as u8).saturating_add(1),
                        phase: "error".to_string(),
                        tool_name: calls.first().map(|(n, _)| n.clone()),
                        summary: "Stall breaker triggered after 3 consecutive identical tool calls"
                            .to_string(),
                        duration_ms: 0,
                    });
                    break 'round_loop;
                }
                let batches = super::bot_fleet_permissions::partition_tool_call_batches(
                    calls,
                    is_read_only_react_tool,
                );
                let mut obs_blocks: Vec<String> = Vec::new();
                for batch in batches {
                    match batch {
                        super::bot_fleet_permissions::ToolExecutionBatch::ReadOnlyParallel(
                            group,
                        ) => {
                            let mut futs = Vec::with_capacity(group.len());
                            for (tool_name, tool_args) in group {
                                let step_idx = (react_trace.len() as u8).saturating_add(1);
                                react_trace.push(ReactTraceStep {
                                    step: step_idx,
                                    phase: "action".to_string(),
                                    tool_name: Some(tool_name.clone()),
                                    summary: format!("LLM requested live tool '{tool_name}'"),
                                    duration_ms: output.duration_ms,
                                });
                                let mut ev_start = build_live_stream_ev(
                                    "step.tool_start",
                                    &execution_id,
                                    &session_id,
                                    project_id,
                                );
                                ev_start.tool_name = Some(tool_name.clone());
                                ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                                ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                                super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);

                                let st_tool = state.clone();
                                let tid_tool = tenant_id.to_string();
                                let pid_tool = project_id.to_string();
                                let sid_tool = session_id.clone();
                                let role_tool = principal_role.clone();
                                let tname_clone = tool_name.clone();
                                let targs_clone = inject_execution_scope_into_tool_args(
                                    &tool_args,
                                    &extra.portal_key,
                                    capsule_id.as_deref(),
                                    extra.node_id.as_deref(),
                                );
                                let cflag_tool = Arc::clone(&cancel_flag);
                                let wr_en = extra.web_research_enabled;
                                let agy_ws = extra.agy_allow_web_search;
                                let approved_once_flag = approved_once_tools.remove(&tool_name);
                                let t0_tool = std::time::Instant::now();
                                futs.push(async move {
                                    let (tool_out, new_evts) =
                                        tokio::task::spawn_blocking(move || {
                                            execute_react_tool(
                                                &ReactToolCallCtx {
                                                    state: &st_tool,
                                                    tenant_id: &tid_tool,
                                                    project_id: &pid_tool,
                                                    session_id: Some(sid_tool.as_str()),
                                                    principal_role: &role_tool,
                                                    cancel_flag: Some(cflag_tool.as_ref()),
                                                    web_research_enabled: wr_en,
                                                    agy_allow_web_search: agy_ws,
                                                    approved_once: approved_once_flag,
                                                },
                                                &tname_clone,
                                                &targs_clone,
                                            )
                                        })
                                        .await
                                        .unwrap_or_else(
                                            |_| {
                                                (
                                                    "{\"error\":\"tool_worker_failed\"}"
                                                        .to_string(),
                                                    Vec::new(),
                                                )
                                            },
                                        );
                                    (
                                        tool_name,
                                        tool_args,
                                        step_idx,
                                        t0_tool.elapsed().as_millis() as u64,
                                        tool_out,
                                        new_evts,
                                    )
                                });
                            }
                            let results = futures_util::future::join_all(futs).await;
                            for (
                                tool_name,
                                tool_args,
                                step_idx,
                                tool_dur_ms,
                                tool_out,
                                mut new_evts,
                            ) in results
                            {
                                collected_ui_events.append(&mut new_evts);
                                let obs_summary = humanize_tool_observation(&tool_name, &tool_out)
                                    .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string());
                                let mut ev_end = build_live_stream_ev(
                                    "step.tool_end",
                                    &execution_id,
                                    &session_id,
                                    project_id,
                                );
                                ev_end.tool_name = Some(tool_name.clone());
                                ev_end.duration_ms = Some(tool_dur_ms);
                                ev_end.summary = Some(obs_summary.clone());
                                super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                                react_trace.push(ReactTraceStep {
                                    step: step_idx.saturating_add(1),
                                    phase: "observation".to_string(),
                                    tool_name: Some(tool_name.clone()),
                                    summary: obs_summary,
                                    duration_ms: tool_dur_ms,
                                });
                                if let Some(err_sig) =
                                    compute_tool_error_signature(&tool_name, &tool_args, &tool_out)
                                {
                                    if last_tool_error_sig.as_deref() == Some(err_sig.as_str()) {
                                        consecutive_tool_errors =
                                            consecutive_tool_errors.saturating_add(1);
                                    } else {
                                        last_tool_error_sig = Some(err_sig);
                                        consecutive_tool_errors = 1;
                                    }
                                    if consecutive_tool_errors >= 3 {
                                        stall_breaker_count = stall_breaker_count.saturating_add(1);
                                        react_trace.push(ReactTraceStep {
                                            step: (react_trace.len() as u8).saturating_add(1),
                                            phase: "error".to_string(),
                                            tool_name: Some(tool_name),
                                            summary: "Stall breaker triggered after 3 consecutive identical tool errors".to_string(),
                                            duration_ms: 0,
                                        });
                                        break 'round_loop;
                                    }
                                } else {
                                    last_tool_error_sig = None;
                                    consecutive_tool_errors = 0;
                                }
                                obs_blocks.push(format_react_tool_observation_content(
                                    &tool_out,
                                    &turn_nonce,
                                ));
                            }
                        }
                        super::bot_fleet_permissions::ToolExecutionBatch::InteractiveAsk((
                            tool_name,
                            tool_args,
                        )) => {
                            let step_idx = (react_trace.len() as u8).saturating_add(1);
                            react_trace.push(ReactTraceStep {
                                step: step_idx,
                                phase: "action".to_string(),
                                tool_name: Some(tool_name.clone()),
                                summary: format!("Waiting for user decision on '{tool_name}'"),
                                duration_ms: 0,
                            });
                            // Release BYOS adapter semaphore BEFORE awaiting human input (up to 300s).
                            drop(_adapter_permit.take());
                            let req_id = format!("perm-{}", Uuid::new_v4().simple());
                            let card = super::bot_fleet_permissions::JitPermissionCardPayload {
                                request_id: req_id.clone(),
                                session_id: session_id.clone(),
                                kind: tool_args
                                    .get("kind")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("clarification")
                                    .to_string(),
                                title: tool_args
                                    .get("title")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("Confirmation required")
                                    .to_string(),
                                prompt: tool_args
                                    .get("prompt")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                tool_name: tool_args
                                    .get("toolName")
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string),
                                target_preview: tool_args
                                    .get("targetPreview")
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string),
                                options: tool_args
                                    .get("options")
                                    .and_then(|v| v.as_array())
                                    .map(|arr| {
                                        arr.iter()
                                            .filter_map(|v| v.as_str().map(str::to_string))
                                            .collect()
                                    })
                                    .unwrap_or_default(),
                                created_at_ms: Utc::now().timestamp_millis(),
                            };
                            let decision = match super::bot_fleet_permissions::pending_permission_registry()
                                .register(tenant_id, &live_scope, card.clone())
                            {
                                Ok(rx) => {
                                    let mut ev_card = build_live_stream_ev(
                                        "permission.requested",
                                        &execution_id,
                                        &session_id,
                                        project_id,
                                    );
                                    ev_card.tool_name = Some("cowok_ask_user".to_string());
                                    ev_card.permission_card = serde_json::to_value(&card).ok();
                                    super::bot_fleet_stream::emit_live_event(&live_scope, ev_card);
                                    let cflag_wait = Arc::clone(&cancel_flag);
                                    tokio::select! {
                                        res = rx => res.unwrap_or(super::bot_fleet_permissions::PermissionDecisionPayload {
                                            decision: super::bot_fleet_permissions::PermissionDecisionKind::Deny,
                                            custom_answer: None,
                                            cancelled: true,
                                        }),
                                        _ = async {
                                            loop {
                                                if cflag_wait.load(std::sync::atomic::Ordering::SeqCst) {
                                                    break;
                                                }
                                                tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                                            }
                                        } => {
                                            super::bot_fleet_permissions::pending_permission_registry().cancel_scope(&live_scope);
                                            super::bot_fleet_permissions::PermissionDecisionPayload {
                                                decision: super::bot_fleet_permissions::PermissionDecisionKind::Deny,
                                                custom_answer: None,
                                                cancelled: true,
                                            }
                                        }
                                        _ = tokio::time::sleep(std::time::Duration::from_secs(300)) => {
                                            super::bot_fleet_permissions::pending_permission_registry().cancel_scope(&live_scope);
                                            super::bot_fleet_permissions::PermissionDecisionPayload {
                                                decision: super::bot_fleet_permissions::PermissionDecisionKind::Deny,
                                                custom_answer: None,
                                                cancelled: true,
                                            }
                                        }
                                    }
                                }
                                Err(_) => super::bot_fleet_permissions::PermissionDecisionPayload {
                                    decision: super::bot_fleet_permissions::PermissionDecisionKind::Deny,
                                    custom_answer: None,
                                    cancelled: true,
                                },
                            };
                            if decision.decision
                                == super::bot_fleet_permissions::PermissionDecisionKind::ApproveOnce
                                && !decision.cancelled
                            {
                                if let Some(ref target_tool) = card.tool_name {
                                    approved_once_tools.insert(target_tool.clone());
                                }
                            }
                            let tool_out = serde_json::to_string(&decision)
                                .unwrap_or_else(|_| "{\"cancelled\":true}".to_string());
                            obs_blocks.push(format_react_tool_observation_content(
                                &tool_out,
                                &turn_nonce,
                            ));
                            if cancel_flag.load(std::sync::atomic::Ordering::SeqCst)
                                || decision.cancelled
                            {
                                was_cancelled =
                                    cancel_flag.load(std::sync::atomic::Ordering::SeqCst);
                                break 'round_loop;
                            }
                            let re_sem = byos_per_adapter_semaphore(
                                tenant_id,
                                &sem_profile_key,
                                &chosen_adapter,
                            );
                            match acquire_byos_adapter_slot_with_sse(
                                re_sem,
                                &extra.live_scope,
                                &execution_id,
                                &session_id,
                                project_id,
                                &chosen_adapter,
                                &sem_profile_key,
                                &cancel_flag,
                                slot_wait_budget,
                                std::time::Duration::from_secs(2),
                            )
                            .await
                            {
                                Ok(p) => _adapter_permit = Some(p),
                                Err(_) => break 'round_loop,
                            }
                        }
                        super::bot_fleet_permissions::ToolExecutionBatch::MutatingSerial((
                            tool_name,
                            tool_args,
                        )) => {
                            let step_idx = (react_trace.len() as u8).saturating_add(1);
                            react_trace.push(ReactTraceStep {
                                step: step_idx,
                                phase: "action".to_string(),
                                tool_name: Some(tool_name.clone()),
                                summary: format!("LLM requested live tool '{tool_name}'"),
                                duration_ms: output.duration_ms,
                            });
                            let st_tool = state.clone();
                            let tid_tool = tenant_id.to_string();
                            let pid_tool = project_id.to_string();
                            let sid_tool = session_id.clone();
                            let role_tool = principal_role.clone();
                            let tname_clone = tool_name.clone();
                            let targs_clone = inject_execution_scope_into_tool_args(
                                &tool_args,
                                &extra.portal_key,
                                capsule_id.as_deref(),
                                extra.node_id.as_deref(),
                            );
                            let cflag_tool = Arc::clone(&cancel_flag);
                            let wr_en = extra.web_research_enabled;
                            let agy_ws = extra.agy_allow_web_search;
                            let approved_once_flag = approved_once_tools.remove(&tool_name);
                            let mut ev_start = build_live_stream_ev(
                                "step.tool_start",
                                &execution_id,
                                &session_id,
                                project_id,
                            );
                            ev_start.tool_name = Some(tool_name.clone());
                            ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                            ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                            super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
                            let t0_tool = std::time::Instant::now();
                            let (tool_out, mut new_evts) = tokio::task::spawn_blocking(move || {
                                execute_react_tool(
                                    &ReactToolCallCtx {
                                        state: &st_tool,
                                        tenant_id: &tid_tool,
                                        project_id: &pid_tool,
                                        session_id: Some(sid_tool.as_str()),
                                        principal_role: &role_tool,
                                        cancel_flag: Some(cflag_tool.as_ref()),
                                        web_research_enabled: wr_en,
                                        agy_allow_web_search: agy_ws,
                                        approved_once: approved_once_flag,
                                    },
                                    &tname_clone,
                                    &targs_clone,
                                )
                            })
                            .await
                            .unwrap_or_else(|_| {
                                ("{\"error\":\"tool_worker_failed\"}".to_string(), Vec::new())
                            });
                            collected_ui_events.append(&mut new_evts);
                            let tool_dur_ms = t0_tool.elapsed().as_millis() as u64;
                            let obs_summary = humanize_tool_observation(&tool_name, &tool_out)
                                .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string());
                            let mut ev_end = build_live_stream_ev(
                                "step.tool_end",
                                &execution_id,
                                &session_id,
                                project_id,
                            );
                            ev_end.tool_name = Some(tool_name.clone());
                            ev_end.duration_ms = Some(tool_dur_ms);
                            ev_end.summary = Some(obs_summary.clone());
                            super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                            react_trace.push(ReactTraceStep {
                                step: step_idx.saturating_add(1),
                                phase: "observation".to_string(),
                                tool_name: Some(tool_name.clone()),
                                summary: obs_summary,
                                duration_ms: tool_dur_ms,
                            });
                            if let Some(err_sig) =
                                compute_tool_error_signature(&tool_name, &tool_args, &tool_out)
                            {
                                if last_tool_error_sig.as_deref() == Some(err_sig.as_str()) {
                                    consecutive_tool_errors =
                                        consecutive_tool_errors.saturating_add(1);
                                } else {
                                    last_tool_error_sig = Some(err_sig);
                                    consecutive_tool_errors = 1;
                                }
                                if consecutive_tool_errors >= 3 {
                                    stall_breaker_count = stall_breaker_count.saturating_add(1);
                                    react_trace.push(ReactTraceStep {
                                        step: (react_trace.len() as u8).saturating_add(1),
                                        phase: "error".to_string(),
                                        tool_name: Some(tool_name),
                                        summary: "Stall breaker triggered after 3 consecutive identical tool errors".to_string(),
                                        duration_ms: 0,
                                    });
                                    break 'round_loop;
                                }
                            } else {
                                last_tool_error_sig = None;
                                consecutive_tool_errors = 0;
                            }
                            obs_blocks.push(format_react_tool_observation_content(
                                &tool_out,
                                &turn_nonce,
                            ));
                        }
                    }
                }
                let remaining_after_tool =
                    total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
                let next_hint = if round + 2 >= max_rounds
                    || remaining_after_tool <= FINAL_SYNTHESIS_RESERVE_MS + 35_000
                {
                    "This is your final synthesis round. Do NOT emit another tool_call. Summarize cleanly in the user's language: (1) which specs, userflow nodes, or screens were saved/updated, (2) which waves/tasks remain next, and (3) one clear prompt the user can send to continue."
                } else {
                    "You may call up to 4 read-only `cowok_*` tools in parallel (or mutating tools sequentially) if needed, or synthesize your final natural-language answer with clear progress and next steps."
                };
                let steer_tail = drain_checkpoint_steers_for_round(
                    &live_scope,
                    &execution_id,
                    &session_id,
                    project_id,
                )
                .map(|s| format!("\n\n{s}"))
                .unwrap_or_default();
                let delta_msg = format!(
                    "[TOOL_OBSERVATION round={}]\n{}\n\n{}{}",
                    round + 1,
                    obs_blocks.join("\n\n"),
                    next_hint,
                    steer_tail
                );
                active_prompt.push_str("\n\n");
                active_prompt.push_str(&delta_msg);
                agy_pending_delta_prompt = Some(delta_msg.clone());
                cli_pending_delta_prompt = Some(delta_msg);
                last_round_ran_tool = true;
                continue;
            }
        }

        if !full_web_mode {
            let verify_step_num = (react_trace.len() as u8).saturating_add(1);
            let (preview_opt, verify_step) =
                extract_and_verify_preview_html(&raw_text_owned, verify_step_num);
            if preview_opt.is_none()
                && is_unclosed_html_fence(&raw_text_owned)
                && enable_react
                && !is_forced_final_round
                && round + 1 < max_rounds
                && total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                    > FINAL_SYNTHESIS_RESERVE_MS + 10_000
            {
                react_trace.push(ReactTraceStep {
                    step: verify_step_num,
                    phase: "verify".to_string(),
                    tool_name: Some("audit_html_qc".to_string()),
                    summary: "HTML prototype truncated before </html>; requesting concise <= 24 KiB re-synthesis".to_string(),
                    duration_ms: 0,
                });
                let delta_msg = "[PREVIEW_TRUNCATED_FEEDBACK]\nYour previous ```html block was truncated before closing `</html>` and closing ```` ``` ````.\nEmit a sleek, compact HTML5 prototype strictly <= 24 KiB (~350-500 lines using concise single-line CSS classes) so the complete document finishes cleanly with `</html>` and closing ```` ``` ````.".to_string();
                active_prompt.push_str("\n\n");
                active_prompt.push_str(&delta_msg);
                agy_pending_delta_prompt = Some(delta_msg.clone());
                cli_pending_delta_prompt = Some(delta_msg);
                continue;
            }
            let sanitizer_failed = preview_opt.is_none()
                && verify_step
                    .as_ref()
                    .is_some_and(|s| s.summary.contains("skipped by AppPreview sanitizer"));
            if let Some(vs) = verify_step {
                react_trace.push(vs.clone());
                if sanitizer_failed
                    && enable_react
                    && !is_forced_final_round
                    && round + 1 < max_rounds
                    && total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                        > FINAL_SYNTHESIS_RESERVE_MS + 10_000
                {
                    let delta_msg = format!(
                        "[PREVIEW_SANITIZER_FEEDBACK]\nYour HTML prototype failed Live Preview sanitization: {}.\nRemove forbidden constructs/tags (no `<script>`, no `on*`, keep valid semantic SVG/CSS) and emit your fixed complete response now.",
                        vs.summary
                    );
                    active_prompt.push_str("\n\n");
                    active_prompt.push_str(&delta_msg);
                    agy_pending_delta_prompt = Some(delta_msg.clone());
                    cli_pending_delta_prompt = Some(delta_msg);
                    continue;
                }
            }
            verified_preview_html = preview_opt;
        }
        break;
    }

    let safe_reply_raw = if was_cancelled && raw_text_owned.trim().is_empty() {
        "Stopped response as requested.".to_string()
    } else {
        sanitize_raw_tool_call_only_reply(&raw_text_owned, &react_trace)
    };
    let norm = PostExecutionNormalizer::normalize(&safe_reply_raw);
    let byos_elapsed_ms = loop_start.elapsed().as_millis() as u64;
    let byos_had_drift = last_timed_out || norm.normalized_content.trim().is_empty();
    let byos_telemetry_source = if executed_rounds_count > 0 && all_rounds_provider_actual {
        "provider_actual"
    } else {
        "unmeasured_cli"
    };
    let (emit_in_toks, emit_out_toks, emit_cache_read, emit_cache_create) =
        if byos_telemetry_source == "provider_actual" {
            (
                total_provider_input_tokens,
                total_provider_output_tokens,
                total_provider_cache_read_tokens,
                total_provider_cache_creation_tokens,
            )
        } else {
            (0, 0, 0, 0)
        };
    emit_bot_fleet_v39_telemetry(
        state,
        BotFleetTelemetryParams {
            tenant_id,
            project_id,
            session_id: &session_id,
            portal_key: &extra.portal_key,
            adapter_kind: &chosen_adapter,
            model_family: resolved_model_id.as_deref().unwrap_or(&chosen_adapter),
            prompt_text: &active_prompt,
            output_text: &norm.normalized_content,
            skill_trace: skill_trace.as_ref(),
            react_trace: &react_trace,
            cached_tokens: emit_cache_read,
            provider_input_tokens: emit_in_toks,
            provider_output_tokens: emit_out_toks,
            provider_cache_creation_tokens: emit_cache_create,
            telemetry_source: byos_telemetry_source,
            stall_breaker_count,
            latency_ms: byos_elapsed_ms as i64,
            had_drift: byos_had_drift,
            is_stateless_cli_probe: false,
        },
    );
    if persist_history && !was_cancelled {
        if let Err(err) = persist_session_turns_and_messages_with_thread(
            state,
            tenant_id,
            project_id,
            &session_id,
            &execution_id,
            Some(&chosen_adapter),
            resolved_model_id.as_deref(),
            &raw_user_prompt,
            &norm.normalized_content,
            &extra.cas_media_refs,
            &[],
            &[],
            emit_in_toks,
            emit_out_toks,
            emit_cache_read,
            emit_cache_create,
            byos_telemetry_source,
            Some(ProviderThreadSyncInfo {
                adapter_id: chosen_adapter.clone(),
                profile_key: active_profile_key_owned,
                external_thread_id: active_external_thread_id,
                thread_epoch: target_thread_epoch,
            }),
        ) {
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BOT_FLEET_PERSIST_FAILED",
                "Failed persisting BYOS session turns/thread",
                &err,
            );
        }
    }
    let mut ev_delta = build_live_stream_ev("text.delta", &execution_id, &session_id, project_id);
    ev_delta.delta = Some(norm.normalized_content.clone());
    super::bot_fleet_stream::emit_live_event(&live_scope, ev_delta);
    let mut ev_done = build_live_stream_ev(
        if was_cancelled {
            "turn.cancelled"
        } else {
            "turn.completed"
        },
        &execution_id,
        &session_id,
        project_id,
    );
    ev_done.duration_ms = Some(byos_elapsed_ms);
    super::bot_fleet_stream::emit_live_event(&live_scope, ev_done);
    ok_response(
        BotFleetExecuteData {
            execution_id,
            mode: "byos".to_string(),
            adapter_id: Some(chosen_adapter),
            provider_id: None,
            model_id,
            normalized_content: norm.normalized_content,
            extracted_json: norm.extracted_json,
            ansi_sequences_stripped: norm.ansi_sequences_stripped,
            json_blocks_extracted: norm.json_blocks_extracted,
            svg_viewboxes_injected: norm.svg_viewboxes_injected,
            cooldown_applied: false,
            failover_providers: Vec::new(),
            pgid_reaped: last_pgid_reaped,
            timed_out: last_timed_out,
            duration_ms: byos_elapsed_ms,
            executed_at: Utc::now().timestamp_millis(),
            skill_trace,
            react_trace,
            ui_events: collected_ui_events,
            preview_html: verified_preview_html,
            non_vision_attachment_warning: extra.non_vision_warning,
        },
        request_id,
    )
}

/// `GET /api/v1/bot-fleet/providers/status`
pub async fn handle_get_bot_fleet_providers_status(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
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

    let state_clone = state.clone();
    let tenant_id = principal.tenant_id.clone();
    let tenant_for_snap = tenant_id.clone();
    let (adapters, configured_byok) = tokio::task::spawn_blocking(move || {
        let adapters = CliAdapterRegistry::probe_all();
        let (_, configured) = load_tenant_byok_credentials(&state_clone, &tenant_id);
        (adapters, configured)
    })
    .await
    .unwrap_or_else(|_| (Vec::new(), Vec::new()));

    let ready_adapter_count = adapters.iter().filter(|a| a.sandbox_ready).count();
    let byok_providers = gateway_cooldowns().snapshot(&tenant_for_snap, &configured_byok);

    ok_response(
        BotFleetProvidersStatusData {
            sandbox_protocol: "posix_0600_fd_pgid".to_string(),
            session_dir_isolated: true,
            adapter_count: adapters.len(),
            ready_adapter_count,
            adapters,
            byok_providers,
            checked_at: Utc::now().to_rfc3339(),
        },
        request_id,
    )
}

/// `POST /api/v1/bot-fleet/execute`
pub async fn handle_bot_fleet_execute(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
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
    if body.len() > MAX_EXECUTE_BODY_BYTES {
        return error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Bot fleet execute request body exceeds 256 KiB limit",
            Some("body".to_string()),
            None,
            request_id,
        );
    }

    let req: BotFleetExecuteRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid bot-fleet execute payload: {e}"),
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let prompt = req.prompt.trim();
    if prompt.is_empty() || prompt.len() > MAX_PROMPT_LEN {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "prompt must be between 1 and 120,000 characters",
            Some("prompt".to_string()),
            None,
            request_id,
        );
    }
    let safe_session_id = match validate_session_id(&req.session_id) {
        Ok(sid) => sid,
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
    let (inferred_prefix, cleaned_model_id): (Option<String>, Option<String>) = match req
        .model_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => {
            if let Some((pfx, rest)) = raw.split_once(':') {
                let pfx_low = pfx.trim().to_ascii_lowercase();
                let rest_trim = rest.trim();
                if matches!(
                    pfx_low.as_str(),
                    "gemini"
                        | "google"
                        | "claude"
                        | "anthropic"
                        | "openai"
                        | "codex"
                        | "deepseek"
                        | "openrouter"
                        | "byos"
                        | "ollama"
                        | "agy"
                        | "opencode"
                        | "qwen"
                        | "pi"
                        | "copilot"
                        | "cursor"
                ) && !rest_trim.is_empty()
                {
                    (Some(pfx_low), Some(rest_trim.to_string()))
                } else {
                    (None, Some(raw.to_string()))
                }
            } else {
                (None, Some(raw.to_string()))
            }
        }
        None => (None, None),
    };

    let effective_provider_id = req
        .provider_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            inferred_prefix.as_deref().and_then(|p| {
                let canon = canonical_provider_id(p);
                CANONICAL_BYOK_PROVIDERS
                    .contains(&canon.as_str())
                    .then_some(canon)
            })
        });

    if let Some(ref raw_model) = cleaned_model_id {
        let is_gemini = effective_provider_id
            .as_deref()
            .is_some_and(|p| canonical_provider_id(p) == "gemini");
        if validate_model_id(raw_model, !is_gemini).is_err() {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "modelId failed strict format validation",
                Some("modelId".to_string()),
                None,
                request_id,
            );
        }
    }

    let mode = req.mode.trim().to_ascii_lowercase();
    if !matches!(mode.as_str(), "byos" | "byok" | "auto") {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "mode must be 'byos', 'byok', or 'auto'",
            Some("mode".to_string()),
            None,
            request_id,
        );
    }
    let timeout_ms = req.timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);

    let (tenant_id, resolved_project_id) = match req
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(project_id) => match verify_project_access(
            &state,
            project_id,
            &headers,
            caller.as_ref().map(|e| &e.0),
            &principal,
            &request_id,
        ) {
            Ok(tid) => {
                if let Ok(conn) = state.registry.pool().connection() {
                    let existing_session_tenant: Option<String> = conn
                        .query_row(
                            "SELECT tenant_id FROM chat_sessions WHERE id = ?1",
                            params![&safe_session_id],
                            |r| r.get(0),
                        )
                        .optional()
                        .ok()
                        .flatten();
                    if let Some(ref sess_tenant) = existing_session_tenant {
                        if sess_tenant.trim() != tid.trim() {
                            return error_response(
                                StatusCode::FORBIDDEN,
                                "SESSION_TENANT_MISMATCH",
                                "Cross-tenant session access forbidden",
                                Some("sessionId".to_string()),
                                None,
                                request_id,
                            );
                        }
                    }
                }
                (tid, project_id.to_string())
            }
            Err(resp) => return resp,
        },
        None => match ensure_standalone_project_access(
            &state,
            &principal,
            &safe_session_id,
            &request_id,
        ) {
            Ok(pair) => pair,
            Err(resp) => return resp,
        },
    };

    let execution_id = Uuid::new_v4().to_string();
    let live_scope = super::bot_fleet_stream::canonical_live_scope_key(
        &tenant_id,
        req.project_id.as_deref(),
        &safe_session_id,
    );
    let portal_key = req
        .portal_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string();
    let requested_attachment_ids = req.attachment_ids.clone().unwrap_or_default();

    // Compile 2-breakpoint progressive skill context (Tier-1 index + Tier-2 JIT SKILL.md + Tier-3 refs + SQLite history)
    // upfront so BOTH BYOS CLI and BYOK HTTP lanes benefit from UnifiedSkillCatalog and emit skillTrace telemetry.
    let state_meta = state.clone();
    let tid_meta = tenant_id.clone();
    let pid_meta = resolved_project_id.clone();
    let sid_meta = safe_session_id.clone();
    let prompt_meta = prompt.to_string();
    let model_for_compile = cleaned_model_id.clone();
    let raw_user_prompt = prompt.to_string();
    let disable_react_tools = should_disable_react_tools(req.tool_mode.as_deref(), prompt);
    let persist_history = resolve_default_persist_history(req.persist_history, &safe_session_id);
    let turn_nonce = spec_registry::skill_router::generate_turn_nonce();
    let routing_intent = plugin_host::UnifiedSkillCatalog::extract_routing_intent(prompt);
    let computed_phase = infer_turn_phase(&routing_intent).to_string();

    let (
        model_registry,
        cache_hints,
        compiled_zone2_dynamic,
        compiled_agy_prompt,
        compiled_byos_prompt,
        skill_trace,
        allow_cross_provider_failover,
        history_wire,
        wire_tools,
        estimated_zone1_tokens,
    ) = match tokio::task::spawn_blocking(move || {
        let models = load_tenant_model_registry(&state_meta, &tid_meta);
        let history =
            load_session_conversation_history(&state_meta, &tid_meta, &pid_meta, &sid_meta);
        let history_wire =
            load_byok_wire_history_turns(&state_meta, &tid_meta, &pid_meta, &sid_meta, &history);
        let wire_tools = if disable_react_tools {
            Vec::new()
        } else {
            build_active_wire_tool_definitions(&state_meta, &tid_meta)
        };
        let allow_cross =
            super::decision::load_cross_provider_failover_pref(&state_meta, &tid_meta, &pid_meta);
        let (catalog_sha, compiled, trace) = compile_orchestrator_turn_prompt_with_trace_and_model(
            &state_meta,
            &tid_meta,
            &pid_meta,
            &prompt_meta,
            history,
            model_for_compile.as_deref(),
        );
        let zone2_dynamic = compiled.zone2_dynamic_tail.clone();
        let zone1_toks = compiled.zone1_tokens;
        let skill_ids: Vec<&str> = trace
            .activated_skills
            .iter()
            .map(|s| s.skill_id.as_str())
            .collect();
        let tier1_summary = if skill_ids.is_empty() {
            String::new()
        } else {
            format!("[TIER1_SKILL_SUMMARY] {}\n\n", skill_ids.join(", "))
        };
        let hist_section = compiled
            .history_breakpoint_block
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|h| format!("[CONVERSATION_HISTORY]\n{h}\n\n"))
            .unwrap_or_default();
        let agy_full = format!("{tier1_summary}{hist_section}{zone2_dynamic}");
        let byos_full = format!(
            "{}\n\n{}",
            compiled.zone1_static_prefix, compiled.zone2_turn_tail
        );
        let hints = PromptCacheHints {
            project_id: pid_meta,
            catalog_sha256: catalog_sha,
            zone1_static_prefix: Some(compiled.zone1_static_prefix),
            cached_content_name: None,
            history_breakpoint_block: compiled.history_breakpoint_block,
        };
        (
            models,
            hints,
            zone2_dynamic,
            agy_full,
            byos_full,
            Some(trace),
            allow_cross,
            history_wire,
            wire_tools,
            zone1_toks,
        )
    })
    .await
    {
        Ok(tuple) => {
            if let Some(ref tr) = tuple.5 {
                let skills: Vec<String> = tr
                    .activated_skills
                    .iter()
                    .map(|s| s.skill_id.clone())
                    .collect();
                let mut ev_start = build_live_stream_ev(
                    "turn.started",
                    &execution_id,
                    &safe_session_id,
                    &resolved_project_id,
                );
                ev_start.activated_skills = Some(skills);
                ev_start.focus = Some("Đã nạp ngữ cảnh & kỹ năng thiết kế...".to_string());
                super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
            }
            tuple
        }
        Err(join_err) => {
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BOT_FLEET_PROMPT_COMPILE_PANIC",
                "spawn_blocking prompt compiler worker failed",
                &join_err.to_string(),
            );
            (
                Vec::new(),
                PromptCacheHints::default(),
                prompt.to_string(),
                prompt.to_string(),
                prompt.to_string(),
                None,
                false,
                Vec::new(),
                Vec::new(),
                0,
            )
        }
    };

    let full_web_mode = is_full_web_deliverable_prompt(prompt);
    let explicit_byos = mode == "byos" || (mode == "auto" && req.adapter_id.is_some());

    if explicit_byos {
        let adapter_id = req
            .adapter_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                CliAdapterRegistry::probe_all()
                    .into_iter()
                    .find(|a| a.sandbox_ready)
                    .map(|a| a.id)
            });
        let Some(chosen_adapter) = adapter_id else {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "No ready BYOS CLI adapter found on host",
                Some("adapterId".to_string()),
                Some(serde_json::json!({ "reason": "NO_PROVIDER_CONFIGURED" })),
                request_id,
            );
        };
        let mut byos_payload = if chosen_adapter == "echo-test" {
            prompt.to_string()
        } else if chosen_adapter == "agy" {
            compiled_agy_prompt.clone()
        } else {
            compiled_byos_prompt
        };
        let mut resumed_base_prompt = if chosen_adapter == "echo-test" {
            prompt.to_string()
        } else {
            compiled_zone2_dynamic.clone()
        };
        let st_att = state.clone();
        let tid_att = tenant_id.clone();
        let pid_att = resolved_project_id.clone();
        let sid_att = safe_session_id.clone();
        let att_ids = requested_attachment_ids.clone();
        let supports_vis =
            model_supports_vision(Some(&chosen_adapter), cleaned_model_id.as_deref());
        let local_provider = matches!(chosen_adapter.as_str(), "ollama" | "lmstudio" | "local");
        let nonce_att = turn_nonce.clone();
        let hydrated = tokio::task::spawn_blocking(move || {
            hydrate_cas_attachments_for_session(
                &st_att,
                &tid_att,
                &pid_att,
                &sid_att,
                &att_ids,
                supports_vis,
                local_provider,
                &nonce_att,
            )
        })
        .await
        .unwrap_or_default();
        if hydrated.block_local_only {
            let warn_msg = hydrated.non_vision_warning.clone().unwrap_or_else(|| {
                "Local-only non-vision model cannot inspect attached image(s).".to_string()
            });
            return ok_response(
                BotFleetExecuteData {
                    execution_id,
                    mode: "byos".to_string(),
                    adapter_id: Some(chosen_adapter),
                    provider_id: None,
                    model_id: cleaned_model_id,
                    normalized_content: warn_msg.clone(),
                    extracted_json: None,
                    ansi_sequences_stripped: 0,
                    json_blocks_extracted: 0,
                    svg_viewboxes_injected: 0,
                    cooldown_applied: false,
                    failover_providers: Vec::new(),
                    pgid_reaped: false,
                    timed_out: false,
                    duration_ms: 0,
                    executed_at: Utc::now().timestamp_millis(),
                    skill_trace,
                    react_trace: Vec::new(),
                    ui_events: Vec::new(),
                    preview_html: None,
                    non_vision_attachment_warning: Some(warn_msg),
                },
                request_id,
            );
        }
        if !hydrated.inline_notes.is_empty() {
            let joined_notes = hydrated.inline_notes.join("\n\n");
            byos_payload.push_str("\n\n");
            byos_payload.push_str(&joined_notes);
            resumed_base_prompt.push_str("\n\n");
            resumed_base_prompt.push_str(&joined_notes);
        }
        let effective_byos_timeout = if chosen_adapter == "agy" {
            timeout_ms.clamp(180_000, MAX_TIMEOUT_MS)
        } else {
            timeout_ms
        };
        return execute_byos_adapter(
            &state,
            &tenant_id,
            &resolved_project_id,
            principal.role.clone(),
            req.capsule_id.clone(),
            execution_id,
            safe_session_id,
            chosen_adapter,
            cleaned_model_id,
            req.reasoning_effort,
            raw_user_prompt,
            byos_payload,
            computed_phase,
            full_web_mode,
            disable_react_tools,
            persist_history,
            effective_byos_timeout,
            skill_trace,
            ByosExecutionExtra {
                live_scope,
                portal_key,
                node_id: req.node_id,
                cas_media_refs: hydrated.cas_media_refs,
                non_vision_warning: hydrated.non_vision_warning,
                turn_nonce,
                resumed_base_prompt,
                web_research_enabled: req.web_research_enabled.unwrap_or(true),
                agy_allow_web_search: req.agy_allow_web_search.unwrap_or(false),
            },
            request_id,
        )
        .await;
    }

    // Load tenant-scoped BYOK credentials from encrypted VaultStore + RAM-only VaultStore
    let state_clone = state.clone();
    let tid_clone = tenant_id.clone();
    let (creds, _) = match tokio::task::spawn_blocking(move || {
        load_tenant_byok_credentials(&state_clone, &tid_clone)
    })
    .await
    {
        Ok(res) => res,
        Err(join_err) => {
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BOT_FLEET_VAULT_LOAD_PANIC",
                "load_tenant_byok_credentials worker panicked",
                &join_err.to_string(),
            );
            (Vec::new(), Vec::new())
        }
    };

    // If caller explicitly selected a BYOS CLI-prefixed model (e.g. `codex:gpt-5.6-luna`) and no BYOK
    // credential exists for that provider in `auto` mode, dispatch directly to the matching BYOS CLI adapter.
    if mode == "auto" {
        if let Some(ref pfx) = inferred_prefix {
            let has_matching_byok = creds
                .iter()
                .any(|c| canonical_provider_id(&c.provider_id) == canonical_provider_id(pfx));
            let is_cli_only_prefix = matches!(
                pfx.as_str(),
                "codex" | "opencode" | "qwen" | "pi" | "copilot" | "cursor" | "agy"
            ) || (!has_matching_byok
                && matches!(pfx.as_str(), "claude" | "gemini"));
            if is_cli_only_prefix {
                let target_adapter = pfx.clone();
                let ready_match = tokio::task::spawn_blocking(move || {
                    CliAdapterRegistry::probe_all()
                        .into_iter()
                        .find(|a| a.sandbox_ready && a.id == target_adapter)
                        .map(|a| a.id)
                })
                .await
                .ok()
                .flatten();
                if let Some(chosen_adapter) = ready_match {
                    let mut byos_payload = if chosen_adapter == "echo-test" {
                        prompt.to_string()
                    } else if chosen_adapter == "agy" {
                        compiled_agy_prompt.clone()
                    } else {
                        compiled_byos_prompt
                    };
                    let mut resumed_base_prompt = if chosen_adapter == "echo-test" {
                        prompt.to_string()
                    } else {
                        compiled_zone2_dynamic.clone()
                    };
                    let st_att = state.clone();
                    let tid_att = tenant_id.clone();
                    let pid_att = resolved_project_id.clone();
                    let sid_att = safe_session_id.clone();
                    let att_ids = requested_attachment_ids.clone();
                    let supports_vis =
                        model_supports_vision(Some(&chosen_adapter), cleaned_model_id.as_deref());
                    let nonce_att = turn_nonce.clone();
                    let hydrated = tokio::task::spawn_blocking(move || {
                        hydrate_cas_attachments_for_session(
                            &st_att,
                            &tid_att,
                            &pid_att,
                            &sid_att,
                            &att_ids,
                            supports_vis,
                            false,
                            &nonce_att,
                        )
                    })
                    .await
                    .unwrap_or_default();
                    if hydrated.block_local_only {
                        let warn_msg = hydrated.non_vision_warning.clone().unwrap_or_else(|| {
                            "Local-only non-vision model cannot inspect attached image(s)."
                                .to_string()
                        });
                        return ok_response(
                            BotFleetExecuteData {
                                execution_id,
                                mode: "byos".to_string(),
                                adapter_id: Some(chosen_adapter),
                                provider_id: None,
                                model_id: cleaned_model_id,
                                normalized_content: warn_msg.clone(),
                                extracted_json: None,
                                ansi_sequences_stripped: 0,
                                json_blocks_extracted: 0,
                                svg_viewboxes_injected: 0,
                                cooldown_applied: false,
                                failover_providers: Vec::new(),
                                pgid_reaped: false,
                                timed_out: false,
                                duration_ms: 0,
                                executed_at: Utc::now().timestamp_millis(),
                                skill_trace,
                                react_trace: Vec::new(),
                                ui_events: Vec::new(),
                                preview_html: None,
                                non_vision_attachment_warning: Some(warn_msg),
                            },
                            request_id,
                        );
                    }
                    if !hydrated.inline_notes.is_empty() {
                        let joined_notes = hydrated.inline_notes.join("\n\n");
                        byos_payload.push_str("\n\n");
                        byos_payload.push_str(&joined_notes);
                        resumed_base_prompt.push_str("\n\n");
                        resumed_base_prompt.push_str(&joined_notes);
                    }
                    let effective_byos_timeout = if chosen_adapter == "agy" {
                        timeout_ms.clamp(180_000, MAX_TIMEOUT_MS)
                    } else {
                        timeout_ms
                    };
                    return execute_byos_adapter(
                        &state,
                        &tenant_id,
                        &resolved_project_id,
                        principal.role.clone(),
                        req.capsule_id.clone(),
                        execution_id,
                        safe_session_id,
                        chosen_adapter,
                        cleaned_model_id,
                        req.reasoning_effort,
                        raw_user_prompt,
                        byos_payload,
                        computed_phase,
                        full_web_mode,
                        disable_react_tools,
                        persist_history,
                        effective_byos_timeout,
                        skill_trace,
                        ByosExecutionExtra {
                            live_scope,
                            portal_key,
                            node_id: req.node_id,
                            cas_media_refs: hydrated.cas_media_refs,
                            non_vision_warning: hydrated.non_vision_warning,
                            turn_nonce,
                            resumed_base_prompt,
                            web_research_enabled: req.web_research_enabled.unwrap_or(true),
                            agy_allow_web_search: req.agy_allow_web_search.unwrap_or(false),
                        },
                        request_id,
                    )
                    .await;
                }
            }
        }
    }

    // In mode == "auto", if no BYOK creds exist, fall back to a ready BYOS CLI adapter while
    // respecting active `byos_accounts` rows and cooldowns (preferring active non-cooling accounts).
    if creds.is_empty() {
        if mode == "auto" {
            let state_fb = state.clone();
            let tid_fb = tenant_id.clone();
            let ready_adapter = tokio::task::spawn_blocking(move || {
                let now_ms = Utc::now().timestamp_millis();
                let cd_tracker = gateway_cooldowns();
                let ready_list: Vec<_> = CliAdapterRegistry::probe_all()
                    .into_iter()
                    .filter(|a| a.sandbox_ready)
                    .collect();

                let is_cooling = |adapter_id: &str, active: Option<&ActiveByosAccountBinding>| -> bool {
                    let canon = bot_fleet::canonical_byos_flagship_provider_id(adapter_id);
                    let gw_cool = cd_tracker
                        .remaining_cooldown_secs(&tid_fb, adapter_id)
                        .is_some()
                        || (canon != adapter_id
                            && cd_tracker
                                .remaining_cooldown_secs(&tid_fb, &canon)
                                .is_some());
                    let db_cool = active
                        .and_then(|acc| acc.cooldown_until)
                        .is_some_and(|until| until > now_ms);
                    gw_cool || db_cool
                };

                // First preference: an adapter with an active `byos_accounts` row that is not cooling down.
                for adapter in &ready_list {
                    let active = load_active_byos_account_for_adapter(&state_fb, &tid_fb, &adapter.id);
                    if active.is_some() && !is_cooling(&adapter.id, active.as_ref()) {
                        return Some(adapter.id.clone());
                    }
                }
                // Second preference: any ready adapter not cooling down (and not explicitly left with
                // only inactive accounts after ManualOnly delete).
                let conn_opt = state_fb.registry.pool().connection().ok();
                for adapter in &ready_list {
                    let canon = bot_fleet::canonical_byos_flagship_provider_id(&adapter.id);
                    let has_only_inactive_rows = conn_opt.as_ref().is_some_and(|conn| {
                        let total: i64 = conn
                            .query_row(
                                "SELECT COUNT(*) FROM byos_accounts
                                 WHERE tenant_id = ?1 AND (provider_id = ?2 OR provider_id = ?3)",
                                params![tid_fb, adapter.id, canon],
                                |r| r.get(0),
                            )
                            .unwrap_or(0);
                        let active_cnt: i64 = conn
                            .query_row(
                                "SELECT COUNT(*) FROM byos_accounts
                                 WHERE tenant_id = ?1 AND (provider_id = ?2 OR provider_id = ?3) AND is_active = 1",
                                params![tid_fb, adapter.id, canon],
                                |r| r.get(0),
                            )
                            .unwrap_or(0);
                        total > 0 && active_cnt == 0
                    });
                    if !has_only_inactive_rows && !is_cooling(&adapter.id, None) {
                        return Some(adapter.id.clone());
                    }
                }
                None
            })
            .await
            .ok()
            .flatten();
            if let Some(chosen_adapter) = ready_adapter {
                let mut byos_payload = if chosen_adapter == "echo-test" {
                    prompt.to_string()
                } else if chosen_adapter == "agy" {
                    compiled_agy_prompt
                } else {
                    compiled_byos_prompt
                };
                let mut resumed_base_prompt = if chosen_adapter == "echo-test" {
                    prompt.to_string()
                } else {
                    compiled_zone2_dynamic.clone()
                };
                let st_att = state.clone();
                let tid_att = tenant_id.clone();
                let pid_att = resolved_project_id.clone();
                let sid_att = safe_session_id.clone();
                let att_ids = requested_attachment_ids.clone();
                let supports_vis =
                    model_supports_vision(Some(&chosen_adapter), cleaned_model_id.as_deref());
                let nonce_att = turn_nonce.clone();
                let hydrated = tokio::task::spawn_blocking(move || {
                    hydrate_cas_attachments_for_session(
                        &st_att,
                        &tid_att,
                        &pid_att,
                        &sid_att,
                        &att_ids,
                        supports_vis,
                        false,
                        &nonce_att,
                    )
                })
                .await
                .unwrap_or_default();
                if hydrated.block_local_only {
                    let warn_msg = hydrated.non_vision_warning.clone().unwrap_or_else(|| {
                        "Local-only non-vision model cannot inspect attached image(s).".to_string()
                    });
                    return ok_response(
                        BotFleetExecuteData {
                            execution_id,
                            mode: "byos".to_string(),
                            adapter_id: Some(chosen_adapter),
                            provider_id: None,
                            model_id: cleaned_model_id,
                            normalized_content: warn_msg.clone(),
                            extracted_json: None,
                            ansi_sequences_stripped: 0,
                            json_blocks_extracted: 0,
                            svg_viewboxes_injected: 0,
                            cooldown_applied: false,
                            failover_providers: Vec::new(),
                            pgid_reaped: false,
                            timed_out: false,
                            duration_ms: 0,
                            executed_at: Utc::now().timestamp_millis(),
                            skill_trace,
                            react_trace: Vec::new(),
                            ui_events: Vec::new(),
                            preview_html: None,
                            non_vision_attachment_warning: Some(warn_msg),
                        },
                        request_id,
                    );
                }
                if !hydrated.inline_notes.is_empty() {
                    let joined_notes = hydrated.inline_notes.join("\n\n");
                    byos_payload.push_str("\n\n");
                    byos_payload.push_str(&joined_notes);
                    resumed_base_prompt.push_str("\n\n");
                    resumed_base_prompt.push_str(&joined_notes);
                }
                let effective_byos_timeout = if chosen_adapter == "agy" {
                    timeout_ms.clamp(180_000, MAX_TIMEOUT_MS)
                } else {
                    timeout_ms
                };
                return execute_byos_adapter(
                    &state,
                    &tenant_id,
                    &resolved_project_id,
                    principal.role.clone(),
                    req.capsule_id.clone(),
                    execution_id,
                    safe_session_id,
                    chosen_adapter,
                    cleaned_model_id,
                    req.reasoning_effort,
                    raw_user_prompt,
                    byos_payload,
                    computed_phase,
                    full_web_mode,
                    disable_react_tools,
                    persist_history,
                    effective_byos_timeout,
                    skill_trace,
                    ByosExecutionExtra {
                        live_scope,
                        portal_key,
                        node_id: req.node_id,
                        cas_media_refs: hydrated.cas_media_refs,
                        non_vision_warning: hydrated.non_vision_warning,
                        turn_nonce,
                        resumed_base_prompt,
                        web_research_enabled: req.web_research_enabled.unwrap_or(true),
                        agy_allow_web_search: req.agy_allow_web_search.unwrap_or(false),
                    },
                    request_id,
                )
                .await;
            }
        }
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "No BYOK provider credentials configured in VaultStore",
            Some("providerId".to_string()),
            Some(serde_json::json!({ "reason": "NO_PROVIDER_CONFIGURED" })),
            request_id,
        );
    }

    let (cand_provider, cand_model) = {
        let preferred = effective_provider_id.as_deref().map(canonical_provider_id);
        let picked = preferred
            .as_deref()
            .and_then(|p| {
                creds
                    .iter()
                    .find(|c| canonical_provider_id(&c.provider_id) == p)
            })
            .or_else(|| creds.first());
        let p = picked
            .map(|c| canonical_provider_id(&c.provider_id))
            .unwrap_or_else(|| "openai".to_string());
        let m = normalize_upstream_model_id(&p, cleaned_model_id.as_deref(), &model_registry);
        (p, m)
    };
    let byok_supports_vision = model_supports_vision(Some(&cand_provider), Some(&cand_model));
    let byok_local_provider = matches!(cand_provider.as_str(), "ollama" | "lmstudio" | "local");
    let st_byok_att = state.clone();
    let tid_byok_att = tenant_id.clone();
    let pid_byok_att = resolved_project_id.clone();
    let sid_byok_att = safe_session_id.clone();
    let att_ids_byok = requested_attachment_ids.clone();
    let nonce_byok_att = turn_nonce.clone();
    let byok_hydrated = tokio::task::spawn_blocking(move || {
        hydrate_cas_attachments_for_session(
            &st_byok_att,
            &tid_byok_att,
            &pid_byok_att,
            &sid_byok_att,
            &att_ids_byok,
            byok_supports_vision,
            byok_local_provider,
            &nonce_byok_att,
        )
    })
    .await
    .unwrap_or_default();
    if byok_hydrated.block_local_only {
        let warn_msg = byok_hydrated.non_vision_warning.clone().unwrap_or_else(|| {
            "Local-only non-vision model cannot inspect attached image(s).".to_string()
        });
        return ok_response(
            BotFleetExecuteData {
                execution_id,
                mode: "byok".to_string(),
                adapter_id: None,
                provider_id: Some(cand_provider),
                model_id: Some(cand_model),
                normalized_content: warn_msg.clone(),
                extracted_json: None,
                ansi_sequences_stripped: 0,
                json_blocks_extracted: 0,
                svg_viewboxes_injected: 0,
                cooldown_applied: false,
                failover_providers: Vec::new(),
                pgid_reaped: false,
                timed_out: false,
                duration_ms: 0,
                executed_at: Utc::now().timestamp_millis(),
                skill_trace,
                react_trace: Vec::new(),
                ui_events: Vec::new(),
                preview_html: None,
                non_vision_attachment_warning: Some(warn_msg),
            },
            request_id,
        );
    }

    let router = ByokGatewayRouter::new(gateway_cooldowns())
        .with_cross_provider_failover(allow_cross_provider_failover)
        .with_model_registry(model_registry);
    let mut react_trace: Vec<ReactTraceStep> = Vec::new();
    let mut collected_ui_events: Vec<serde_json::Value> = Vec::new();
    let mut active_zone2 = compiled_zone2_dynamic;
    if !byok_hydrated.inline_notes.is_empty() {
        active_zone2.push_str("\n\n");
        active_zone2.push_str(&byok_hydrated.inline_notes.join("\n\n"));
    }
    let initial_wire_hist_len = history_wire.len();
    let mut byok_wire_ctx = ByokWireContext {
        session_id: Some(safe_session_id.clone()),
        zone1_prefix_sha256: skill_trace.as_ref().map(|s| s.zone1_prefix_sha256.clone()),
        multi_turn_messages: history_wire,
        media_parts: byok_hydrated.media_parts,
        tools: wire_tools,
        active_multimodal_window_turns: None,
        estimated_zone1_tokens,
        prefer_gemini_implicit_default: true,
        enable_extended_ttl: true,
    };
    if portal_key != "default" || req.capsule_id.is_some() || req.node_id.is_some() {
        active_zone2.push_str(&format!(
            "\n\n[ACTIVE_SCOPE portalKey={} capsuleId={} nodeId={}]",
            portal_key,
            req.capsule_id.as_deref().unwrap_or("none"),
            req.node_id.as_deref().unwrap_or("none"),
        ));
    }

    // Step 1 (Real Project Observation): preload Tier-1 + Tier-2 specs + unified promoted patterns
    if resolved_project_id != "standalone" {
        let st_obs = state.clone();
        let tid_obs = tenant_id.clone();
        let pid_obs = resolved_project_id.clone();
        let cap_obs = req.capsule_id.clone();
        let sid_obs = safe_session_id.clone();
        let ph_obs = computed_phase.clone();
        if let Ok((obs_block, obs_step)) = tokio::task::spawn_blocking(move || {
            observe_project_state_and_specs(
                &st_obs,
                &tid_obs,
                &pid_obs,
                cap_obs.as_deref(),
                Some(sid_obs.as_str()),
                &ph_obs,
            )
        })
        .await
        {
            react_trace.push(obs_step);
            if !obs_block.is_empty() {
                active_zone2.push_str(&obs_block);
            }
        }
        if !disable_react_tools {
            active_zone2.push_str(build_autonomous_react_contract(full_web_mode));
        }
    }

    let loop_start = std::time::Instant::now();
    if let Some(prev_cancel) = state
        .active_bot_fleet_runs
        .cancel_session(&tenant_id, &safe_session_id)
    {
        let _ = tokio::time::timeout(
            std::time::Duration::from_millis(1200),
            prev_cancel.done_notify.notified(),
        )
        .await;
    }
    let (byok_cancel_flag, _byok_pgid, _byok_run_guard) =
        state
            .active_bot_fleet_runs
            .register(&tenant_id, &safe_session_id, &execution_id);
    let mut total_duration_ms = 0u64;
    let mut total_provider_input_tokens = 0i64;
    let mut total_provider_output_tokens = 0i64;
    let mut total_provider_cache_read_tokens = 0i64;
    let mut total_provider_cache_creation_tokens = 0i64;
    let mut any_provider_actual = false;
    let mut byok_cancelled = false;
    let mut byok_last_error_sig: Option<String> = None;
    let mut byok_consecutive_errors = 0u32;
    let mut byok_stall_breaker_count = 0i64;
    let mut final_res: Option<bot_fleet::ByokExecutionResult> = None;
    let mut verified_preview_html: Option<String> = None;
    let mut last_err: Option<BotFleetError> = None;
    let mut forced_final_synthesis_used = false;
    let mut last_round_ran_tool = false;
    let byok_max_rounds = if disable_react_tools {
        1
    } else {
        super::bot_fleet_permissions::MAX_DYNAMIC_REACT_ROUNDS
    };
    let mut byok_dynamic_budget =
        super::bot_fleet_permissions::DynamicReactBudget::new(timeout_ms, byok_max_rounds);
    let byok_wr_en = req.web_research_enabled.unwrap_or(true);
    let byok_agy_ws = req.agy_allow_web_search.unwrap_or(false);

    for round in 0..byok_max_rounds {
        if byok_cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
            byok_cancelled = true;
            break;
        }
        let remaining_ms = timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
        let mut is_forced_final_round = false;
        if round > 0 {
            if !forced_final_synthesis_used
                && last_round_ran_tool
                && (8_000..=FINAL_SYNTHESIS_RESERVE_MS + 20_000).contains(&remaining_ms)
            {
                forced_final_synthesis_used = true;
                is_forced_final_round = true;
                active_zone2.push_str("\n\n[FINAL_SYNTHESIS_REQUIRED] Do NOT emit any ```tool_call``` block. Summarize clearly in the user's language: (1) exactly which specs, userflow nodes, or screens were saved/updated in this turn, (2) which waves or tasks remain next, and (3) one clear next prompt the user can reply with to continue.");
            } else if remaining_ms < 8_000
                || (remaining_ms <= FINAL_SYNTHESIS_RESERVE_MS && !last_round_ran_tool)
            {
                let step_num = (react_trace.len() as u8).saturating_add(1);
                react_trace.push(ReactTraceStep {
                    step: step_num,
                    phase: "error".to_string(),
                    tool_name: None,
                    summary: format!(
                        "Remaining budget ({remaining_ms}ms) below synthesis reserve threshold before round {}",
                        round + 1
                    ),
                    duration_ms: loop_start.elapsed().as_millis() as u64,
                });
                break;
            }
        }
        last_round_ran_tool = false;
        let turn_timeout = if timeout_ms <= 30_000 {
            remaining_ms
        } else {
            remaining_ms.min(120_000)
        };
        match router
            .execute_with_failover_and_context(
                &tenant_id,
                &active_zone2,
                effective_provider_id.as_deref(),
                cleaned_model_id.as_deref(),
                &creds,
                turn_timeout,
                Some(&cache_hints),
                req.reasoning_effort.as_deref(),
                Some(&byok_wire_ctx),
            )
            .await
        {
            Ok(res) => {
                total_duration_ms = total_duration_ms.saturating_add(res.duration_ms);
                total_provider_input_tokens = total_provider_input_tokens
                    .saturating_add(res.cache_telemetry.input_tokens as i64);
                total_provider_output_tokens = total_provider_output_tokens
                    .saturating_add(res.cache_telemetry.output_tokens as i64);
                total_provider_cache_read_tokens = total_provider_cache_read_tokens
                    .saturating_add(res.cache_telemetry.cache_read_tokens as i64);
                total_provider_cache_creation_tokens = total_provider_cache_creation_tokens
                    .saturating_add(res.cache_telemetry.cache_creation_tokens as i64);
                if res.cache_telemetry.telemetry_source == "provider_actual" {
                    any_provider_actual = true;
                }
                if byok_cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
                    byok_cancelled = true;
                    final_res = Some(res);
                    break;
                }
                if !is_forced_final_round
                    && byok_dynamic_budget.can_continue_round(round)
                    && round + 1 < byok_max_rounds
                {
                    let native_calls: Vec<_> =
                        res.native_tool_calls.iter().take(8).cloned().collect();
                    let fallback_calls = if native_calls.is_empty() {
                        super::bot_fleet_permissions::extract_react_tool_calls(&res.raw_content)
                    } else {
                        Vec::new()
                    };
                    if !native_calls.is_empty() || !fallback_calls.is_empty() {
                        let remaining_after_tool_est =
                            timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
                        let steer_tail = drain_checkpoint_steers_for_round(
                            &live_scope,
                            &execution_id,
                            &safe_session_id,
                            &resolved_project_id,
                        )
                        .map(|s| format!("\n\n{s}"))
                        .unwrap_or_default();
                        let next_hint = if round + 2 >= byok_max_rounds
                            || remaining_after_tool_est <= FINAL_SYNTHESIS_RESERVE_MS + 20_000
                        {
                            "This is your final synthesis round. Now synthesize your final response cleanly without emitting another tool_call."
                        } else {
                            "You may call one more tool if needed, or synthesize your final natural-language answer with an HTML5 ```html ... ``` prototype."
                        };
                        let mut hit_stall_breaker = false;
                        if !native_calls.is_empty() {
                            for native_tc in &native_calls {
                                if byok_dynamic_budget.record_call_and_check_stall(
                                    &native_tc.name,
                                    &native_tc.arguments,
                                ) {
                                    byok_stall_breaker_count =
                                        byok_stall_breaker_count.saturating_add(1);
                                    react_trace.push(ReactTraceStep {
                                        step: (react_trace.len() as u8).saturating_add(1),
                                        phase: "error".to_string(),
                                        tool_name: Some(native_tc.name.clone()),
                                        summary: "Stall breaker triggered after 3 consecutive identical tool calls".to_string(),
                                        duration_ms: 0,
                                    });
                                    hit_stall_breaker = true;
                                    break;
                                }
                            }
                            if hit_stall_breaker {
                                final_res = Some(res);
                                break;
                            }
                            if round == 0 {
                                byok_wire_ctx.multi_turn_messages.push(WireTurnMessage {
                                    role: "user".to_string(),
                                    content: active_zone2.clone(),
                                    ..Default::default()
                                });
                            } else if !steer_tail.trim().is_empty() {
                                byok_wire_ctx.multi_turn_messages.push(WireTurnMessage {
                                    role: "user".to_string(),
                                    content: steer_tail.trim().to_string(),
                                    ..Default::default()
                                });
                            }
                            byok_wire_ctx.multi_turn_messages.push(WireTurnMessage {
                                role: "assistant".to_string(),
                                content: res.raw_content.clone(),
                                provider_id: Some(res.provider_id.clone()),
                                model_id: Some(res.model_id.clone()),
                                provider_opaque_blocks: res.provider_opaque_blocks.clone(),
                                tool_calls: native_calls.clone(),
                                ..Default::default()
                            });
                            for native_tc in native_calls {
                                let tool_name = native_tc.name.clone();
                                let tool_args = native_tc.arguments.clone();
                                let step_idx = (react_trace.len() as u8).saturating_add(1);
                                react_trace.push(ReactTraceStep {
                                    step: step_idx,
                                    phase: "action".to_string(),
                                    tool_name: Some(tool_name.clone()),
                                    summary: format!("LLM requested live tool '{tool_name}'"),
                                    duration_ms: res.duration_ms,
                                });
                                let st_tool = state.clone();
                                let tid_tool = tenant_id.clone();
                                let pid_tool = resolved_project_id.clone();
                                let sid_tool = safe_session_id.clone();
                                let role_tool = principal.role.clone();
                                let tname_clone = tool_name.clone();
                                let targs_clone = inject_execution_scope_into_tool_args(
                                    &tool_args,
                                    &portal_key,
                                    req.capsule_id.as_deref(),
                                    req.node_id.as_deref(),
                                );
                                let mut ev_start = build_live_stream_ev(
                                    "step.tool_start",
                                    &execution_id,
                                    &safe_session_id,
                                    &resolved_project_id,
                                );
                                ev_start.tool_name = Some(tool_name.clone());
                                ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                                ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                                super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
                                let t0_tool = std::time::Instant::now();
                                let cflag_tool = Arc::clone(&byok_cancel_flag);
                                let (tool_out, mut new_evts) =
                                    tokio::task::spawn_blocking(move || {
                                        execute_react_tool(
                                            &ReactToolCallCtx {
                                                state: &st_tool,
                                                tenant_id: &tid_tool,
                                                project_id: &pid_tool,
                                                session_id: Some(sid_tool.as_str()),
                                                principal_role: &role_tool,
                                                cancel_flag: Some(cflag_tool.as_ref()),
                                                web_research_enabled: byok_wr_en,
                                                agy_allow_web_search: byok_agy_ws,
                                                approved_once: false,
                                            },
                                            &tname_clone,
                                            &targs_clone,
                                        )
                                    })
                                    .await
                                    .unwrap_or_else(|_| {
                                        (
                                            "{\"error\":\"tool_worker_failed\"}".to_string(),
                                            Vec::new(),
                                        )
                                    });
                                collected_ui_events.append(&mut new_evts);
                                let tool_dur_ms = t0_tool.elapsed().as_millis() as u64;
                                let obs_summary = humanize_tool_observation(&tool_name, &tool_out)
                                    .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string());
                                let mut ev_end = build_live_stream_ev(
                                    "step.tool_end",
                                    &execution_id,
                                    &safe_session_id,
                                    &resolved_project_id,
                                );
                                ev_end.tool_name = Some(tool_name.clone());
                                ev_end.duration_ms = Some(tool_dur_ms);
                                ev_end.summary = Some(obs_summary.clone());
                                super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                                react_trace.push(ReactTraceStep {
                                    step: step_idx.saturating_add(1),
                                    phase: "observation".to_string(),
                                    tool_name: Some(tool_name.clone()),
                                    summary: obs_summary,
                                    duration_ms: tool_dur_ms,
                                });
                                byok_wire_ctx.multi_turn_messages.push(WireTurnMessage {
                                    role: "tool".to_string(),
                                    content: format_react_tool_observation_content(
                                        &tool_out,
                                        &turn_nonce,
                                    ),
                                    tool_call_id: Some(native_tc.id),
                                    tool_name: Some(tool_name.clone()),
                                    ..Default::default()
                                });
                                if let Some(err_sig) =
                                    compute_tool_error_signature(&tool_name, &tool_args, &tool_out)
                                {
                                    if byok_last_error_sig.as_deref() == Some(err_sig.as_str()) {
                                        byok_consecutive_errors =
                                            byok_consecutive_errors.saturating_add(1);
                                    } else {
                                        byok_last_error_sig = Some(err_sig);
                                        byok_consecutive_errors = 1;
                                    }
                                    if byok_consecutive_errors >= 3 {
                                        byok_stall_breaker_count =
                                            byok_stall_breaker_count.saturating_add(1);
                                        react_trace.push(ReactTraceStep {
                                            step: (react_trace.len() as u8).saturating_add(1),
                                            phase: "error".to_string(),
                                            tool_name: Some(tool_name),
                                            summary: "Stall breaker triggered after 3 consecutive identical tool errors".to_string(),
                                            duration_ms: 0,
                                        });
                                        hit_stall_breaker = true;
                                        break;
                                    }
                                } else {
                                    byok_last_error_sig = None;
                                    byok_consecutive_errors = 0;
                                }
                            }
                            if hit_stall_breaker {
                                final_res = Some(res);
                                break;
                            }
                            active_zone2 = format!("{next_hint}{steer_tail}");
                        } else if !fallback_calls.is_empty() {
                            for (t, a) in &fallback_calls {
                                if byok_dynamic_budget.record_call_and_check_stall(t, a) {
                                    byok_stall_breaker_count =
                                        byok_stall_breaker_count.saturating_add(1);
                                    react_trace.push(ReactTraceStep {
                                        step: (react_trace.len() as u8).saturating_add(1),
                                        phase: "error".to_string(),
                                        tool_name: Some(t.clone()),
                                        summary: "Stall breaker triggered after 3 consecutive identical tool calls".to_string(),
                                        duration_ms: 0,
                                    });
                                    hit_stall_breaker = true;
                                    break;
                                }
                            }
                            if hit_stall_breaker {
                                final_res = Some(res);
                                break;
                            }
                            let batches = super::bot_fleet_permissions::partition_tool_call_batches(
                                fallback_calls,
                                is_read_only_react_tool,
                            );
                            let mut obs_blocks: Vec<String> = Vec::new();
                            let mut batch_stall = false;
                            for batch in batches {
                                let seq_items: Vec<(String, serde_json::Value)> = match batch {
                                    super::bot_fleet_permissions::ToolExecutionBatch::ReadOnlyParallel(group) => {
                                        let mut futs = Vec::with_capacity(group.len());
                                        let mut meta = Vec::with_capacity(group.len());
                                        for (tool_name, tool_args) in group {
                                            let step_idx = (react_trace.len() as u8).saturating_add(1);
                                            react_trace.push(ReactTraceStep {
                                                step: step_idx,
                                                phase: "action".to_string(),
                                                tool_name: Some(tool_name.clone()),
                                                summary: format!("LLM requested live tool '{tool_name}'"),
                                                duration_ms: res.duration_ms,
                                            });
                                            let mut ev_start = build_live_stream_ev(
                                                "step.tool_start",
                                                &execution_id,
                                                &safe_session_id,
                                                &resolved_project_id,
                                            );
                                            ev_start.tool_name = Some(tool_name.clone());
                                            ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                                            ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                                            super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
                                            let st_tool = state.clone();
                                            let tid_tool = tenant_id.clone();
                                            let pid_tool = resolved_project_id.clone();
                                            let sid_tool = safe_session_id.clone();
                                            let role_tool = principal.role.clone();
                                            let tname_clone = tool_name.clone();
                                            let targs_clone = inject_execution_scope_into_tool_args(
                                                &tool_args,
                                                &portal_key,
                                                req.capsule_id.as_deref(),
                                                req.node_id.as_deref(),
                                            );
                                            let cflag_tool = Arc::clone(&byok_cancel_flag);
                                            let t0_tool = std::time::Instant::now();
                                            meta.push((step_idx, tool_name, tool_args, t0_tool));
                                            futs.push(async move {
                                                tokio::task::spawn_blocking(move || {
                                                    execute_react_tool(
                                                        &ReactToolCallCtx {
                                                            state: &st_tool,
                                                            tenant_id: &tid_tool,
                                                            project_id: &pid_tool,
                                                            session_id: Some(sid_tool.as_str()),
                                                            principal_role: &role_tool,
                                                            cancel_flag: Some(cflag_tool.as_ref()),
                                                            web_research_enabled: byok_wr_en,
                                                            agy_allow_web_search: byok_agy_ws,
                                                            approved_once: false,
                                                        },
                                                        &tname_clone,
                                                        &targs_clone,
                                                    )
                                                })
                                                .await
                                                .unwrap_or_else(|_| {
                                                    ("{\"error\":\"tool_worker_failed\"}".to_string(), Vec::new())
                                                })
                                            });
                                        }
                                        let results = futures_util::future::join_all(futs).await;
                                        for ((step_idx, tool_name, tool_args, t0_tool), (tool_out, mut new_evts)) in
                                            meta.into_iter().zip(results)
                                        {
                                            collected_ui_events.append(&mut new_evts);
                                            let tool_dur_ms = t0_tool.elapsed().as_millis() as u64;
                                            let obs_summary = humanize_tool_observation(&tool_name, &tool_out)
                                                .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string());
                                            let mut ev_end = build_live_stream_ev(
                                                "step.tool_end",
                                                &execution_id,
                                                &safe_session_id,
                                                &resolved_project_id,
                                            );
                                            ev_end.tool_name = Some(tool_name.clone());
                                            ev_end.duration_ms = Some(tool_dur_ms);
                                            ev_end.summary = Some(obs_summary.clone());
                                            super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                                            react_trace.push(ReactTraceStep {
                                                step: step_idx.saturating_add(1),
                                                phase: "observation".to_string(),
                                                tool_name: Some(tool_name.clone()),
                                                summary: obs_summary,
                                                duration_ms: tool_dur_ms,
                                            });
                                            obs_blocks.push(format!(
                                                "[TOOL_OBSERVATION round={} tool={tool_name}]\n{}",
                                                round + 1,
                                                format_react_tool_observation_content(&tool_out, &turn_nonce),
                                            ));
                                            if let Some(err_sig) =
                                                compute_tool_error_signature(&tool_name, &tool_args, &tool_out)
                                            {
                                                if byok_last_error_sig.as_deref() == Some(err_sig.as_str()) {
                                                    byok_consecutive_errors =
                                                        byok_consecutive_errors.saturating_add(1);
                                                } else {
                                                    byok_last_error_sig = Some(err_sig);
                                                    byok_consecutive_errors = 1;
                                                }
                                                if byok_consecutive_errors >= 3 {
                                                    byok_stall_breaker_count =
                                                        byok_stall_breaker_count.saturating_add(1);
                                                    react_trace.push(ReactTraceStep {
                                                        step: (react_trace.len() as u8).saturating_add(1),
                                                        phase: "error".to_string(),
                                                        tool_name: Some(tool_name),
                                                        summary: "Stall breaker triggered after 3 consecutive identical tool errors".to_string(),
                                                        duration_ms: 0,
                                                    });
                                                    batch_stall = true;
                                                    break;
                                                }
                                            } else {
                                                byok_last_error_sig = None;
                                                byok_consecutive_errors = 0;
                                            }
                                        }
                                        if batch_stall {
                                            break;
                                        }
                                        Vec::new()
                                    }
                                    super::bot_fleet_permissions::ToolExecutionBatch::InteractiveAsk(item) => vec![item],
                                    super::bot_fleet_permissions::ToolExecutionBatch::MutatingSerial(item) => vec![item],
                                };
                                for (tool_name, tool_args) in seq_items {
                                    let step_idx = (react_trace.len() as u8).saturating_add(1);
                                    react_trace.push(ReactTraceStep {
                                        step: step_idx,
                                        phase: "action".to_string(),
                                        tool_name: Some(tool_name.clone()),
                                        summary: format!("LLM requested live tool '{tool_name}'"),
                                        duration_ms: res.duration_ms,
                                    });
                                    let st_tool = state.clone();
                                    let tid_tool = tenant_id.clone();
                                    let pid_tool = resolved_project_id.clone();
                                    let sid_tool = safe_session_id.clone();
                                    let role_tool = principal.role.clone();
                                    let tname_clone = tool_name.clone();
                                    let targs_clone = inject_execution_scope_into_tool_args(
                                        &tool_args,
                                        &portal_key,
                                        req.capsule_id.as_deref(),
                                        req.node_id.as_deref(),
                                    );
                                    let mut ev_start = build_live_stream_ev(
                                        "step.tool_start",
                                        &execution_id,
                                        &safe_session_id,
                                        &resolved_project_id,
                                    );
                                    ev_start.tool_name = Some(tool_name.clone());
                                    ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                                    ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                                    super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
                                    let t0_tool = std::time::Instant::now();
                                    let cflag_tool = Arc::clone(&byok_cancel_flag);
                                    let (tool_out, mut new_evts) =
                                        tokio::task::spawn_blocking(move || {
                                            execute_react_tool(
                                                &ReactToolCallCtx {
                                                    state: &st_tool,
                                                    tenant_id: &tid_tool,
                                                    project_id: &pid_tool,
                                                    session_id: Some(sid_tool.as_str()),
                                                    principal_role: &role_tool,
                                                    cancel_flag: Some(cflag_tool.as_ref()),
                                                    web_research_enabled: byok_wr_en,
                                                    agy_allow_web_search: byok_agy_ws,
                                                    approved_once: false,
                                                },
                                                &tname_clone,
                                                &targs_clone,
                                            )
                                        })
                                        .await
                                        .unwrap_or_else(
                                            |_| {
                                                (
                                                    "{\"error\":\"tool_worker_failed\"}"
                                                        .to_string(),
                                                    Vec::new(),
                                                )
                                            },
                                        );
                                    collected_ui_events.append(&mut new_evts);
                                    let tool_dur_ms = t0_tool.elapsed().as_millis() as u64;
                                    let obs_summary =
                                        humanize_tool_observation(&tool_name, &tool_out)
                                            .unwrap_or_else(|| {
                                                OBSERVATION_ERROR_SUMMARY.to_string()
                                            });
                                    let mut ev_end = build_live_stream_ev(
                                        "step.tool_end",
                                        &execution_id,
                                        &safe_session_id,
                                        &resolved_project_id,
                                    );
                                    ev_end.tool_name = Some(tool_name.clone());
                                    ev_end.duration_ms = Some(tool_dur_ms);
                                    ev_end.summary = Some(obs_summary.clone());
                                    super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                                    react_trace.push(ReactTraceStep {
                                        step: step_idx.saturating_add(1),
                                        phase: "observation".to_string(),
                                        tool_name: Some(tool_name.clone()),
                                        summary: obs_summary,
                                        duration_ms: tool_dur_ms,
                                    });
                                    obs_blocks.push(format!(
                                        "[TOOL_OBSERVATION round={} tool={tool_name}]\n{}",
                                        round + 1,
                                        format_react_tool_observation_content(
                                            &tool_out,
                                            &turn_nonce
                                        ),
                                    ));
                                    if let Some(err_sig) = compute_tool_error_signature(
                                        &tool_name, &tool_args, &tool_out,
                                    ) {
                                        if byok_last_error_sig.as_deref() == Some(err_sig.as_str())
                                        {
                                            byok_consecutive_errors =
                                                byok_consecutive_errors.saturating_add(1);
                                        } else {
                                            byok_last_error_sig = Some(err_sig);
                                            byok_consecutive_errors = 1;
                                        }
                                        if byok_consecutive_errors >= 3 {
                                            byok_stall_breaker_count =
                                                byok_stall_breaker_count.saturating_add(1);
                                            react_trace.push(ReactTraceStep {
                                                step: (react_trace.len() as u8).saturating_add(1),
                                                phase: "error".to_string(),
                                                tool_name: Some(tool_name),
                                                summary: "Stall breaker triggered after 3 consecutive identical tool errors".to_string(),
                                                duration_ms: 0,
                                            });
                                            batch_stall = true;
                                            break;
                                        }
                                    } else {
                                        byok_last_error_sig = None;
                                        byok_consecutive_errors = 0;
                                    }
                                }
                                if batch_stall {
                                    break;
                                }
                            }
                            if batch_stall {
                                final_res = Some(res);
                                break;
                            }
                            active_zone2.push_str(&format!(
                                "\n\n{}\n\n{}{}",
                                obs_blocks.join("\n\n"),
                                next_hint,
                                steer_tail
                            ));
                        }
                        final_res = Some(res);
                        last_round_ran_tool = true;
                        continue;
                    }
                }
                final_res = Some(res.clone());
                if !full_web_mode {
                    let verify_step_num = (react_trace.len() as u8).saturating_add(1);
                    let (preview_opt, verify_step) =
                        extract_and_verify_preview_html(&res.raw_content, verify_step_num);
                    let sanitizer_failed = preview_opt.is_none()
                        && verify_step
                            .as_ref()
                            .is_some_and(|s| s.summary.contains("skipped by AppPreview sanitizer"));
                    if let Some(vs) = verify_step {
                        react_trace.push(vs.clone());
                        if sanitizer_failed
                            && byok_dynamic_budget.can_continue_round(round)
                            && round + 1 < byok_max_rounds
                            && timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                                > FINAL_SYNTHESIS_RESERVE_MS + 10_000
                        {
                            active_zone2.push_str(&format!(
                                "\n\n[PREVIEW_SANITIZER_FEEDBACK]\nYour HTML prototype failed Live Preview sanitization: {}.\nFix the disallowed construct (no `<script>`, no `on*`, valid semantic SVG/CSS) and emit your complete fixed response now.",
                                vs.summary
                            ));
                            continue;
                        }
                    }
                    if let Some(ref clean_html) = preview_opt {
                        let contract_defects =
                            html_forge::export_bundler::check_export_interactive_contracts(
                                clean_html,
                            );
                        if !contract_defects.is_empty()
                            && byok_dynamic_budget.can_continue_round(round)
                            && round + 1 < byok_max_rounds
                            && timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                                > FINAL_SYNTHESIS_RESERVE_MS + 10_000
                        {
                            let t0_ic = std::time::Instant::now();
                            let defects_summary: Vec<String> = contract_defects
                                .iter()
                                .take(6)
                                .map(|d| {
                                    format!("{} ({}): {}", d.selector, d.control_kind, d.message)
                                })
                                .collect();
                            react_trace.push(ReactTraceStep {
                                step: (react_trace.len() as u8).saturating_add(1),
                                phase: "verify".to_string(),
                                tool_name: Some("check_export_interactive_contracts".to_string()),
                                summary: format!(
                                    "Found {} interactive pairing defect(s): {}",
                                    contract_defects.len(),
                                    defects_summary
                                        .join(" | ")
                                        .chars()
                                        .take(200)
                                        .collect::<String>()
                                ),
                                duration_ms: t0_ic.elapsed().as_millis() as u64,
                            });
                            verified_preview_html = Some(clean_html.clone());
                            active_zone2.push_str(&format!(
                                "\n\n[PREVIEW_INTERACTIVE_CONTRACT_FEEDBACK]\n\
                                 Your HTML prototype failed interactive control pairing & mobile 390px readiness checks ({} defect(s)):\n- {}\n\
                                 Also verify mobile `@media (max-width: 900px)` sets `flex-wrap: wrap` on `.nav-links`/header so 390px viewport has 0px horizontal overflow.\n\
                                 Repair every missing `[data-cowok-tab-panel]`, `[data-cowok-modal]`, or `hyperframes-scrubber` + `[data-cowok-frame]` target and emit your complete updated ```html ... ``` prototype now.",
                                contract_defects.len(),
                                defects_summary.join("\n- ")
                            ));
                            continue;
                        }
                    }
                    verified_preview_html = preview_opt;
                }
                break;
            }
            Err(e) => {
                if round > 0 {
                    let step_num = (react_trace.len() as u8).saturating_add(1);
                    react_trace.push(ReactTraceStep {
                        step: step_num,
                        phase: "error".to_string(),
                        tool_name: None,
                        summary: format!("LLM round {} failed: {e}", round + 1),
                        duration_ms: loop_start.elapsed().as_millis() as u64,
                    });
                }
                last_err = Some(e);
                break;
            }
        }
    }

    match final_res {
        Some(res) => {
            if res.cooldown_applied {
                persist_live_gateway_cooldowns_for_tenant(&state, &tenant_id);
            }
            let safe_content = if byok_cancelled && res.raw_content.trim().is_empty() {
                "Stopped response as requested.".to_string()
            } else {
                sanitize_raw_tool_call_only_reply(&res.raw_content, &react_trace)
            };
            let norm = PostExecutionNormalizer::normalize(&safe_content);
            let final_dur = total_duration_ms.max(res.duration_ms);
            let telemetry_src = if any_provider_actual {
                "provider_actual"
            } else {
                "estimated"
            };
            emit_bot_fleet_v39_telemetry(
                &state,
                BotFleetTelemetryParams {
                    tenant_id: &tenant_id,
                    project_id: &resolved_project_id,
                    session_id: &safe_session_id,
                    portal_key: &portal_key,
                    adapter_kind: &format!("byok:{}", res.provider_id),
                    model_family: &res.model_id,
                    prompt_text: &active_zone2,
                    output_text: &norm.normalized_content,
                    skill_trace: skill_trace.as_ref(),
                    react_trace: &react_trace,
                    cached_tokens: total_provider_cache_read_tokens,
                    provider_input_tokens: total_provider_input_tokens,
                    provider_output_tokens: total_provider_output_tokens,
                    provider_cache_creation_tokens: total_provider_cache_creation_tokens,
                    telemetry_source: telemetry_src,
                    stall_breaker_count: byok_stall_breaker_count,
                    latency_ms: final_dur as i64,
                    had_drift: norm.normalized_content.trim().is_empty(),
                    is_stateless_cli_probe: false,
                },
            );
            if persist_history && !byok_cancelled {
                persist_session_turns_and_messages(
                    &state,
                    &tenant_id,
                    &resolved_project_id,
                    &safe_session_id,
                    &execution_id,
                    Some(&res.provider_id),
                    Some(&res.model_id),
                    &raw_user_prompt,
                    &norm.normalized_content,
                    &byok_hydrated.cas_media_refs,
                    &res.provider_opaque_blocks,
                    &byok_wire_ctx.multi_turn_messages[initial_wire_hist_len..],
                    total_provider_input_tokens,
                    total_provider_output_tokens,
                    total_provider_cache_read_tokens,
                    total_provider_cache_creation_tokens,
                    telemetry_src,
                );
            }
            let mut ev_delta = build_live_stream_ev(
                "text.delta",
                &execution_id,
                &safe_session_id,
                &resolved_project_id,
            );
            ev_delta.delta = Some(norm.normalized_content.clone());
            super::bot_fleet_stream::emit_live_event(&live_scope, ev_delta);
            let mut ev_done = build_live_stream_ev(
                if byok_cancelled {
                    "turn.cancelled"
                } else {
                    "turn.completed"
                },
                &execution_id,
                &safe_session_id,
                &resolved_project_id,
            );
            ev_done.duration_ms = Some(final_dur);
            super::bot_fleet_stream::emit_live_event(&live_scope, ev_done);
            ok_response(
                BotFleetExecuteData {
                    execution_id,
                    mode: "byok".to_string(),
                    adapter_id: None,
                    provider_id: Some(res.provider_id),
                    model_id: Some(res.model_id),
                    normalized_content: norm.normalized_content,
                    extracted_json: norm.extracted_json,
                    ansi_sequences_stripped: norm.ansi_sequences_stripped,
                    json_blocks_extracted: norm.json_blocks_extracted,
                    svg_viewboxes_injected: norm.svg_viewboxes_injected,
                    cooldown_applied: res.cooldown_applied,
                    failover_providers: res.failover_providers,
                    pgid_reaped: byok_cancelled,
                    timed_out: false,
                    duration_ms: final_dur,
                    executed_at: Utc::now().timestamp_millis(),
                    skill_trace,
                    react_trace,
                    ui_events: collected_ui_events,
                    preview_html: verified_preview_html,
                    non_vision_attachment_warning: byok_hydrated.non_vision_warning,
                },
                request_id,
            )
        }
        None => {
            if byok_cancelled {
                let cancelled_reply = "Stopped response as requested.".to_string();
                let ev_scope = live_scope.clone();
                let mut ev_done = build_live_stream_ev(
                    "turn.cancelled",
                    &execution_id,
                    &safe_session_id,
                    &resolved_project_id,
                );
                ev_done.duration_ms = Some(loop_start.elapsed().as_millis() as u64);
                super::bot_fleet_stream::emit_live_event(&ev_scope, ev_done);
                return ok_response(
                    BotFleetExecuteData {
                        execution_id,
                        mode: "byok".to_string(),
                        adapter_id: None,
                        provider_id: None,
                        model_id: cleaned_model_id,
                        normalized_content: cancelled_reply,
                        extracted_json: None,
                        ansi_sequences_stripped: 0,
                        json_blocks_extracted: 0,
                        svg_viewboxes_injected: 0,
                        cooldown_applied: false,
                        failover_providers: Vec::new(),
                        pgid_reaped: true,
                        timed_out: false,
                        duration_ms: loop_start.elapsed().as_millis() as u64,
                        executed_at: Utc::now().timestamp_millis(),
                        skill_trace,
                        react_trace,
                        ui_events: collected_ui_events,
                        preview_html: verified_preview_html,
                        non_vision_attachment_warning: byok_hydrated.non_vision_warning,
                    },
                    request_id,
                );
            }
            let err_obj = last_err.unwrap_or_else(|| {
                BotFleetError::NoConfiguredProvider("BYOK execution returned no result".into())
            });
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BOT_FLEET_BYOK_FAILED",
                "BYOK execution failed",
                &err_obj.to_string(),
            );
            match err_obj {
                BotFleetError::RateLimitedOrUnavailable {
                    message,
                    cooldown_applied,
                    failover_providers,
                    retry_after_secs,
                } => {
                    if cooldown_applied {
                        persist_live_gateway_cooldowns_for_tenant(&state, &tenant_id);
                    }
                    let err_code = if cooldown_applied {
                        "STORAGE_BUSY"
                    } else {
                        "UPSTREAM_PROVIDER_ERROR"
                    };
                    let retry_hdr = retry_after_secs.unwrap_or(5).max(1).to_string();
                    let mut resp = error_response(
                        StatusCode::SERVICE_UNAVAILABLE,
                        err_code,
                        &message,
                        Some("providerId".to_string()),
                        Some(serde_json::json!({
                            "reason": if cooldown_applied { "RATE_LIMITED_OR_UNAVAILABLE" } else { "UPSTREAM_PROVIDER_ERROR" },
                            "cooldownApplied": cooldown_applied,
                            "failoverProviders": failover_providers,
                        })),
                        request_id,
                    );
                    if let Ok(hv) = retry_hdr.parse() {
                        resp.headers_mut().insert("retry-after", hv);
                    }
                    resp
                }
                e => error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    &e.to_string(),
                    None,
                    None,
                    request_id,
                ),
            }
        }
    }
}

/// `POST /api/v1/bot-fleet/cancel` — Cooperatively cancels and reaps `-PGID` of an active session run.
pub async fn handle_bot_fleet_cancel(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(req): Json<BotFleetCancelRequest>,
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
    let safe_sid = match validate_session_id(&req.session_id) {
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
    let tenant_id = principal.tenant_id.clone();
    let scope_key = super::bot_fleet_stream::canonical_live_scope_key(
        &tenant_id,
        req.project_id.as_deref(),
        &safe_sid,
    );
    super::bot_fleet_permissions::pending_permission_registry().cancel_scope(&scope_key);
    let project_label = req
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("standalone");
    if let Some(cancel) = state
        .active_bot_fleet_runs
        .cancel_session(&tenant_id, &safe_sid)
    {
        let _ = tokio::time::timeout(
            std::time::Duration::from_millis(1200),
            cancel.done_notify.notified(),
        )
        .await;
        let ev = build_live_stream_ev(
            "turn.cancelled",
            &cancel.execution_id,
            &safe_sid,
            project_label,
        );
        super::bot_fleet_stream::emit_live_event(&scope_key, ev);
        return ok_response(
            BotFleetCancelData {
                cancelled: true,
                session_id: safe_sid,
                execution_id: Some(cancel.execution_id),
                killed_pgid: cancel.killed_pgid,
            },
            request_id,
        );
    }
    ok_response(
        BotFleetCancelData {
            cancelled: false,
            session_id: safe_sid,
            execution_id: None,
            killed_pgid: None,
        },
        request_id,
    )
}

/// Canonical Axum sub-router for Story 11.1 (`POST /api/v1/bot-fleet/execute`, `POST /api/v1/bot-fleet/cancel`, `GET /api/v1/bot-fleet/providers/status`).
/// Merge inside `crates/harness-daemon/src/routes/legacy_router.rs` under `build_protected_legacy_router`.
pub fn build_bot_fleet_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/bot-fleet/execute", post(handle_bot_fleet_execute))
        .route("/api/v1/bot-fleet/cancel", post(handle_bot_fleet_cancel))
        .route(
            "/api/v1/bot-fleet/permission-decision",
            post(super::bot_fleet_permissions::handle_bot_fleet_permission_decision),
        )
        .route(
            "/api/v1/bot-fleet/providers/status",
            get(handle_get_bot_fleet_providers_status),
        )
        .route(
            "/api/v1/bot-fleet/stream",
            get(super::bot_fleet_stream::handle_stream_bot_fleet_events),
        )
        .route(
            "/api/v1/bot-fleet/steer",
            post(super::bot_fleet_stream::handle_post_bot_fleet_steer)
                .delete(super::bot_fleet_stream::handle_delete_bot_fleet_steer),
        )
}

fn build_live_stream_ev(
    event_type: &str,
    execution_id: &str,
    session_id: &str,
    project_id: &str,
) -> super::bot_fleet_stream::BotFleetStreamEvent {
    super::bot_fleet_stream::BotFleetStreamEvent {
        event_type: event_type.to_string(),
        execution_id: execution_id.to_string(),
        session_id: session_id.to_string(),
        project_id: project_id.to_string(),
        focus: None,
        adapter_id: None,
        tool_name: None,
        summary: None,
        delta: None,
        duration_ms: None,
        activated_skills: None,
        steer_ids: None,
        permission_card: None,
        timestamp_ms: Utc::now().timestamp_millis(),
    }
}

fn drain_checkpoint_steers_for_round(
    scope_key: &str,
    execution_id: &str,
    session_id: &str,
    project_id: &str,
) -> Option<String> {
    let items = super::bot_fleet_stream::bot_fleet_live_hub().drain_steer(scope_key);
    if items.is_empty() {
        return None;
    }
    let mut ids = Vec::with_capacity(items.len());
    let mut lines = Vec::with_capacity(items.len());
    for item in items {
        ids.push(item.id);
        lines.push(format!("- {}", item.text));
    }
    let mut ev = build_live_stream_ev("steer.injected", execution_id, session_id, project_id);
    ev.steer_ids = Some(ids);
    ev.focus = Some("Đã tiếp nhận chỉ thị bổ sung tại checkpoint an toàn...".to_string());
    super::bot_fleet_stream::emit_live_event(scope_key, ev);
    Some(format!(
        "[USER_FOLLOWUP_STEER]\nThe user sent follow-up guidance mid-run. Incorporate this right away while continuing:\n{}",
        lines.join("\n")
    ))
}

#[cfg(test)]
mod t7_and_cooldown_tests {
    use super::*;
    use http_body_util::BodyExt;

    #[test]
    fn t7_autonomous_react_contract_has_no_hardcoded_amber_or_saas_slop_defaults() {
        for full_web in [false, true] {
            let contract = build_autonomous_react_contract(full_web);
            for forbidden in [
                "#E89A35",
                "#e89a35",
                "#F7F5F0",
                "#FFFDFC",
                "#081E3A",
                "#0057FF",
                "#0EA5E9",
                "constellation|aurora",
                "tilt-3d",
                "Bento cards",
                "pricing-toggle",
            ] {
                assert!(
                    !contract.contains(forbidden),
                    "bot_fleet autonomous contract (full_web={full_web}) must not hardcode '{forbidden}'"
                );
            }
            assert!(
                contract.contains("BRAND_IDENTITY") && contract.contains("DESIGN_TOKENS"),
                "contract must instruct model to honor project Tier-1 BRAND_IDENTITY & DESIGN_TOKENS"
            );
        }
    }

    #[test]
    fn full_web_mode_detection_and_contract_omits_static_preview_restrictions() {
        assert!(is_full_web_deliverable_prompt(
            "Build an interactive WebGL2 fragment shader portfolio with separate styles.css and app.js"
        ));
        assert!(is_full_web_deliverable_prompt(
            "Generate a React TSX dashboard component using framer-motion"
        ));
        assert!(is_full_web_deliverable_prompt(
            "Write multi-section website engineering with html, css, js code blocks"
        ));
        assert!(!is_full_web_deliverable_prompt(
            "Sketch a clean onboarding flow prototype with accessible contrast"
        ));
        assert!(!is_full_web_deliverable_prompt(
            "Design a reaction timeline card"
        ));

        let full_web_contract = build_autonomous_react_contract(true);
        assert!(!full_web_contract.contains("<= 28 KiB"));
        assert!(!full_web_contract.contains("zero `<script>`"));
        assert!(!full_web_contract.contains("zero inline `on*`"));
        assert!(!full_web_contract.contains("#0057FF"));
        assert!(!full_web_contract.contains("Bento cards"));

        let preview_contract = build_autonomous_react_contract(false);
        assert!(preview_contract.contains("<= 28 KiB"));
        assert!(preview_contract.contains("zero `<script>`"));
    }

    #[tokio::test]
    async fn agy_stream_json_extracts_conversation_id_and_timeout_returns_504_without_ndjson_leak()
    {
        let init_only_ndjson = concat!(
            r#"{"event":"init","conversation_id":"conv-9f8e7d6c-1234"}"#,
            "\n",
            r#"{"event":"step_update","step_update":{"text_delta":"   "}}"#,
            "\n"
        );
        assert_eq!(
            extract_agy_conversation_id(init_only_ndjson).as_deref(),
            Some("conv-9f8e7d6c-1234")
        );
        let (parsed, err) = parse_agy_stream_json_output(init_only_ndjson);
        assert!(parsed.is_none(), "init + blank delta must parse as None");
        assert!(err.is_none());

        let resp = build_agy_timeout_error_response(
            "agy",
            180_000,
            true,
            extract_agy_conversation_id(init_only_ndjson).as_deref(),
            None,
            "req-timeout-1".to_string(),
        );
        assert_eq!(resp.status(), StatusCode::GATEWAY_TIMEOUT);
        let bytes = resp.into_body().collect().await.expect("body").to_bytes();
        let body_str = String::from_utf8_lossy(&bytes);
        let json: serde_json::Value = serde_json::from_str(&body_str).expect("valid json error");
        assert_eq!(json["error"]["code"], "EXECUTION_TIMEOUT");
        assert_eq!(
            json["error"]["details"]["conversationId"],
            "conv-9f8e7d6c-1234"
        );
        assert!(
            !body_str.contains(r#""event":"init""#) && !body_str.contains("step_update"),
            "timeout response must never leak raw NDJSON lines: {body_str}"
        );
    }

    #[test]
    fn agy_stream_json_usage_prefers_result_falls_back_to_steps_and_returns_none_on_error() {
        let with_result_usage = concat!(
            r#"{"event":"step_update","step_update":{"usage":{"input_tokens":10,"output_tokens":5,"cache_read_tokens":2}}}"#,
            "\n",
            r#"{"event":"result","result":{"status":"OK","response":"done","usage":{"input_tokens":1200,"output_tokens":340,"cache_read_tokens":800,"cache_creation_tokens":50}}}"#,
            "\n"
        );
        assert_eq!(
            extract_agy_stream_json_usage(with_result_usage),
            Some(AgyStreamUsage {
                input_tokens: 1200,
                output_tokens: 340,
                cache_read_tokens: 800,
                cache_creation_tokens: 50,
            })
        );

        let step_only_usage = concat!(
            r#"{"event":"step_update","step_update":{"usage":{"input_tokens":400,"output_tokens":100,"cache_read_tokens":150}}}"#,
            "\n",
            r#"{"event":"step_update","step_update":{"usage":{"input_tokens":200,"output_tokens":80,"cache_read_tokens":50,"cache_creation_tokens":10}}}"#,
            "\n"
        );
        assert_eq!(
            extract_agy_stream_json_usage(step_only_usage),
            Some(AgyStreamUsage {
                input_tokens: 600,
                output_tokens: 180,
                cache_read_tokens: 200,
                cache_creation_tokens: 10,
            })
        );

        let errored = concat!(
            r#"{"event":"step_update","step_update":{"usage":{"input_tokens":100,"output_tokens":20}}}"#,
            "\n",
            r#"{"event":"result","result":{"status":"ERROR","error":"boom"}}"#,
            "\n"
        );
        assert_eq!(extract_agy_stream_json_usage(errored), None);
        assert_eq!(extract_agy_stream_json_usage(r#"{"event":"init"}"#), None);
        assert_eq!(extract_agy_stream_json_usage(""), None);
    }

    #[test]
    fn agy_extracts_denied_tools_and_forbids_native_web_search_in_headless_prompts() {
        let denied_ndjson = concat!(
            r#"{"event":"step_update","step_update":{"state":"ERROR","step_type":"tool","tool_name":"search_web","tool_info":{"error":{"type":"TOOL_ERROR","message":"permission check failed for custom \"tool:search_web\": user denied permission for custom(tool:search_web)"}}}}"#,
            "\n",
            r#"{"event":"result","result":{"status":"SUCCESS","response":"","denied_actions":[{"action":"custom","display_name":"WebSearch"}]}}"#,
            "\n"
        );
        let denied = extract_agy_denied_tools(denied_ndjson);
        assert_eq!(denied, vec!["search_web", "WebSearch"]);

        let wb_prompt = wrap_agy_stream_json_prompt(
            "Analyze https://github.com/trieu/leo-video-creator",
            false,
        );
        assert!(
            wb_prompt.contains("search_web"),
            "workbench prompt must forbid search_web"
        );
        assert!(
            wb_prompt.contains("read_url_content"),
            "workbench prompt must forbid read_url_content"
        );

        let retry_prompt = wrap_agy_stream_json_no_tool_retry("Analyze repo", &denied, true);
        assert!(retry_prompt.contains("NATIVE_TOOL_UNAVAILABLE_RETRY"));
        assert!(retry_prompt.contains("search_web, WebSearch"));
    }

    #[test]
    fn truncate_spec_excerpt_cleanly_raises_cap_to_3200_on_line_boundary() {
        let mut long_spec = String::new();
        for i in 0..80 {
            long_spec.push_str(&format!(
                "Line {i:02}: Brand token specification and typographic scale definition.\n"
            ));
        }
        let excerpt = truncate_spec_excerpt_cleanly(&long_spec, 3200);
        assert!(excerpt.chars().count() > 1200, "cap should exceed old 1200");
        assert!(excerpt.chars().count() <= 3200);
        assert!(
            excerpt.ends_with('.'),
            "should truncate cleanly at line boundary: tail={:?}",
            &excerpt[excerpt.len().saturating_sub(40)..]
        );
    }

    #[test]
    fn sanitize_raw_tool_call_only_reply_never_leaks_json_or_snake_case_tool_names() {
        let trace = vec![
            ReactTraceStep {
                step: 1,
                phase: "observation".to_string(),
                tool_name: Some("cowok_project_context".to_string()),
                summary: r#"{"nodeCount":117,"projectId":"1564be97-175c-40e6-b08d-9cf606dc9d51","resolvedProject":{"brandIdentityExcerpt":"..."}}"#.to_string(),
                duration_ms: 12,
            },
            ReactTraceStep {
                step: 2,
                phase: "observation".to_string(),
                tool_name: Some("cowok_userflow_graph".to_string()),
                summary: r#"{"code":"INVALID_PORTAL_KEY","message":"Invalid portalKey '[REDACTED]'","recoveryHint":"Call cowok_..."}"#.to_string(),
                duration_ms: 8,
            },
            ReactTraceStep {
                step: 3,
                phase: "observation".to_string(),
                tool_name: Some("cowok_screen_studio".to_string()),
                summary: r#"{"resolvedProject":{"id":"1564be97"},"screens":[{"byteSize":4866}]}"#.to_string(),
                duration_ms: 18,
            },
            ReactTraceStep {
                step: 4,
                phase: "observation".to_string(),
                tool_name: Some("cowok_userflow_graph".to_string()),
                summary: r#"{"code":"OWNERSHIP_OR_PORTAL_CONFLICT","message":"Node id '92da15ce' already belongs to another tenant"}"#.to_string(),
                duration_ms: 9,
            },
        ];

        let raw_only = "```tool_call\n{\"tool\":\"cowok_screen_studio\",\"args\":{}}\n```";
        let sanitized = sanitize_raw_tool_call_only_reply(raw_only, &trace);
        for forbidden in [
            "{\"nodeCount",
            "projectId",
            "INVALID_PORTAL_KEY",
            "OWNERSHIP_OR_PORTAL_CONFLICT",
            "cowok_project_context",
            "cowok_userflow_graph",
            "cowok_screen_studio",
        ] {
            assert!(
                !sanitized.contains(forbidden),
                "reply must not expose raw JSON/tool symbol '{forbidden}': {sanitized}"
            );
        }
        assert!(sanitized.contains("117 màn hình"));
        assert!(sanitized.contains("Canvas"));

        let mixed = "```tool_call\n{\"tool\":\"cowok_userflow_graph\"}\n```\nĐã cập nhật xong 3 cổng cho ứng dụng của bạn.";
        assert_eq!(
            sanitize_raw_tool_call_only_reply(mixed, &trace),
            "Đã cập nhật xong 3 cổng cho ứng dụng của bạn."
        );

        let spec_trace = vec![
            ReactTraceStep {
                step: 1,
                phase: "observation".to_string(),
                tool_name: Some("cowok_export_and_specs".to_string()),
                summary: r#"{"updatedCount":2,"resolvedProject":{"id":"1564be97"}}"#.to_string(),
                duration_ms: 15,
            },
            ReactTraceStep {
                step: 2,
                phase: "observation".to_string(),
                tool_name: Some("cowok_discover".to_string()),
                summary: r#"{"category":"tools","matches":[]}"#.to_string(),
                duration_ms: 4,
            },
        ];
        let spec_fallback = sanitize_raw_tool_call_only_reply(raw_only, &spec_trace);
        assert!(spec_fallback.contains("2 tài liệu đặc tả"));
        assert!(spec_fallback.contains("Tiếp tục Wave tiếp theo"));
        assert!(!spec_fallback.contains("cowok_discover"));
        assert!(!spec_fallback.contains("cowok_export_and_specs"));
    }

    #[test]
    fn humanize_tool_observation_handles_large_json_payloads_and_errors() {
        let padding = "x".repeat(320);
        let read_json = serde_json::json!({
            "resolvedProject": { "id": "proj-1", "slug": "studio", "padding": padding },
            "screenIds": ["home", "dashboard", "settings"],
            "livingSpecCount": 9,
            "livingSpecs": [{ "specKey": "01_PRODUCT_BRIEF", "contentMarkdown": format!("# Brief\n{padding}") }]
        })
        .to_string();
        assert!(read_json.len() > 300);
        assert_eq!(
            humanize_tool_observation("cowok_export_and_specs", &read_json).as_deref(),
            Some("Đã đọc bộ tài liệu đặc tả hiện tại của dự án.")
        );

        let write_json = serde_json::json!({
            "resolvedProject": { "id": "proj-1", "slug": "studio", "padding": padding },
            "updatedCount": 3,
            "updatedSpecs": [
                { "specKey": "01_PRODUCT_BRIEF", "revision": 2 },
                { "specKey": "03_UX_FLOW", "revision": 4 },
                { "specKey": "05_SCREEN_SPECS", "revision": 1 }
            ],
            "note": "Specs persisted to SQLite (revision >= 1) and mirrored to .cowok-design/specs/."
        })
        .to_string();
        assert!(write_json.len() > 300);
        assert_eq!(
            humanize_tool_observation("cowok_export_and_specs", &write_json).as_deref(),
            Some("Đã lưu và cập nhật 3 tài liệu đặc tả chính thức của dự án.")
        );

        let err_json = serde_json::json!({
            "error": "TOOL_DISABLED",
            "tool": "cowok_export_and_specs",
            "detail": format!("Disabled in MCP policy settings: {padding}")
        })
        .to_string();
        assert!(err_json.len() > 300);
        assert_eq!(
            humanize_tool_observation("cowok_export_and_specs", &err_json),
            None
        );

        let code_err_json = serde_json::json!({
            "code": "SPEC_WRITE_REJECTED",
            "message": format!("Invalid specKey: {padding}")
        })
        .to_string();
        assert!(code_err_json.len() > 300);
        assert_eq!(
            humanize_tool_observation("cowok_export_and_specs", &code_err_json),
            None
        );

        let trace = vec![
            ReactTraceStep {
                step: 1,
                phase: "observation".to_string(),
                tool_name: Some("cowok_export_and_specs".to_string()),
                summary: humanize_tool_observation("cowok_export_and_specs", &read_json)
                    .expect("read summary"),
                duration_ms: 10,
            },
            ReactTraceStep {
                step: 2,
                phase: "observation".to_string(),
                tool_name: Some("cowok_export_and_specs".to_string()),
                summary: humanize_tool_observation("cowok_export_and_specs", &write_json)
                    .expect("write summary"),
                duration_ms: 20,
            },
            ReactTraceStep {
                step: 3,
                phase: "observation".to_string(),
                tool_name: Some("cowok_export_and_specs".to_string()),
                summary: humanize_tool_observation("cowok_export_and_specs", &err_json)
                    .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string()),
                duration_ms: 5,
            },
        ];
        let sanitized = sanitize_raw_tool_call_only_reply(
            "```tool_call\n{\"tool\":\"cowok_export_and_specs\",\"args\":{}}\n```",
            &trace,
        );
        assert!(sanitized.contains("Đã đọc bộ tài liệu đặc tả hiện tại của dự án."));
        assert!(sanitized.contains("Đã lưu và cập nhật 3 tài liệu đặc tả chính thức của dự án."));
        assert!(!sanitized.contains(OBSERVATION_ERROR_SUMMARY));
        assert!(!sanitized.contains("TOOL_DISABLED"));
        assert!(!sanitized.contains('{'));
    }

    #[test]
    fn story_18_1_case_insensitive_tool_call_strip_and_stall_sig_and_vision_gate() {
        let stripped = strip_fenced_tool_call_blocks(
            "```TOOL_CALL\n{\"tool\":\"cowok_project_context\",\"args\":{}}\n```\nDone.",
        );
        assert_eq!(stripped, "Done.");

        let sig1 = compute_tool_error_signature(
            "cowok_userflow_graph",
            &serde_json::json!({"node":"n1"}),
            r#"{"code":"ERR_X","message":"boom"}"#,
        );
        let sig2 = compute_tool_error_signature(
            "cowok_userflow_graph",
            &serde_json::json!({"node":"n1"}),
            r#"{"code":"ERR_X","message":"boom"}"#,
        );
        let sig_ok = compute_tool_error_signature(
            "cowok_userflow_graph",
            &serde_json::json!({"node":"n1"}),
            r#"{"ok":true}"#,
        );
        assert!(sig1.is_some());
        assert_eq!(sig1, sig2);
        assert!(sig_ok.is_none());

        assert!(model_supports_vision(
            Some("claude"),
            Some("claude-sonnet-4-6")
        ));
        assert!(model_supports_vision(
            Some("gemini"),
            Some("gemini-2.5-pro")
        ));
        assert!(model_supports_vision(Some("openai"), Some("gpt-5")));
        assert!(!model_supports_vision(
            Some("deepseek"),
            Some("deepseek-chat")
        ));
    }

    #[test]
    fn hi_08_default_policy_approve_once_and_byok_dynamic_budget() {
        let human_only = mcp_gateway::ToolPolicyRecord {
            tool_name: "cowok_publish_live".to_string(),
            permission_tier: mcp_gateway::PermissionTier::HumanOnly,
            enabled: false,
            mcp_callable: false,
            description: "Human only".to_string(),
            updated_at: 0,
        };
        assert!(is_default_tool_policy_blocked(&human_only, false));
        assert!(is_default_tool_policy_blocked(&human_only, true));

        let disabled_non_human = mcp_gateway::ToolPolicyRecord {
            tool_name: "cowok_web_research".to_string(),
            permission_tier: mcp_gateway::PermissionTier::ReadOnly,
            enabled: false,
            mcp_callable: true,
            description: "Disabled read-only".to_string(),
            updated_at: 0,
        };
        assert!(is_default_tool_policy_blocked(&disabled_non_human, false));
        assert!(!is_default_tool_policy_blocked(&disabled_non_human, true));

        let non_callable = mcp_gateway::ToolPolicyRecord {
            tool_name: "cowok_external_mcp_call".to_string(),
            permission_tier: mcp_gateway::PermissionTier::Inspect,
            enabled: true,
            mcp_callable: false,
            description: "Non-callable inspect".to_string(),
            updated_at: 0,
        };
        assert!(is_default_tool_policy_blocked(&non_callable, false));
        assert!(!is_default_tool_policy_blocked(&non_callable, true));

        // BYOK DynamicReactBudget allows rounds beyond legacy cap of 8 and triggers 3-strike stall.
        let mut budget = crate::routes::bot_fleet_permissions::DynamicReactBudget::new(
            180_000,
            crate::routes::bot_fleet_permissions::MAX_DYNAMIC_REACT_ROUNDS,
        );
        assert!(budget.can_continue_round_at_elapsed(10, 5_000));
        assert!(!budget.can_continue_round_at_elapsed(
            crate::routes::bot_fleet_permissions::MAX_DYNAMIC_REACT_ROUNDS,
            5_000
        ));
        let args = serde_json::json!({"query":"design tokens"});
        assert!(!budget.record_call_and_check_stall("cowok_discover", &args));
        assert!(!budget.record_call_and_check_stall("cowok_discover", &args));
        assert!(budget.record_call_and_check_stall("cowok_discover", &args));

        let raw = "```tool_call\n{\"tool\":\"cowok_project_context\",\"args\":{}}\n```\n\
                   ```tool_call\n{\"tool\":\"cowok_qc_audit\",\"args\":{\"strict\":true}}\n```";
        let calls = crate::routes::bot_fleet_permissions::extract_react_tool_calls(raw);
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "cowok_project_context");
        assert_eq!(calls[1].0, "cowok_qc_audit");
    }
}
