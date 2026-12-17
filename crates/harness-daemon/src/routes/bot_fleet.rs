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
use bot_fleet::{
    canonical_provider_id, validate_model_id, validate_session_id, BotFleetError, ByokCredential,
    ByokGatewayRouter, CliAdapterRegistry, CliAdapterStatusDto, CooldownTracker,
    PgidProcessSupervisor, PostExecutionNormalizer, PromptCacheHints, ProviderCooldownDto,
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
    compile_orchestrator_turn_prompt_with_trace, infer_turn_phase,
    load_session_conversation_history, shared_write_actor_for_pool, SkillTraceSummary,
};
use super::support_telemetry::{
    classify_jit_skill_hit, classify_visibility_bucket, record_daemon_crash_nonblocking,
    record_harness_usage_events_nonblocking, HarnessSessionDiagDelta, HarnessUsageEventInput,
};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, FlowPrincipal, LegacyAuthKind, VerifiedLegacyIngress,
};
use crate::vault::VaultStore;

const MAX_EXECUTE_BODY_BYTES: usize = 262_144;
const MAX_PROMPT_LEN: usize = 120_000;
const MIN_TIMEOUT_MS: u64 = 500;
const MAX_TIMEOUT_MS: u64 = 300_000;
const DEFAULT_TIMEOUT_MS: u64 = 240_000;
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
    pub prompt: String,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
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
                        && s.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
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
                if let Some(delta) = val
                    .get("step_update")
                    .and_then(|s| s.get("text_delta"))
                    .and_then(|v| v.as_str())
                {
                    deltas.push_str(delta);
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
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        final_response = Some(resp.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    if final_response.is_none() && !deltas.trim().is_empty() {
        final_response = Some(deltas);
    }
    (final_response, error_msg)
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
        .map(str::to_string)
        .or_else(|| {
            conn.query_row(
                "SELECT id FROM deliverable_capsules
                 WHERE tenant_id = ?1 AND project_id = ?2
                 ORDER BY updated_at DESC LIMIT 1",
                params![tenant_id, project_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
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
    if let Ok(mut stmt) = conn.prepare(
        "SELECT pattern_id, category, pattern_json
         FROM project_ux_patterns
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY locked_at DESC LIMIT 12",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            for (pid, cat, pjson) in rows.flatten() {
                if !seen_pattern_slugs.insert(pid.clone()) {
                    continue;
                }
                let compact: String = pjson
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(140)
                    .collect();
                promoted_lines.push(format!(
                    "- pattern_slug=`{pid}` | category={cat} | source=ux_pattern | spec={compact}"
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

fn persist_bot_fleet_turn_to_session_messages(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    user_prompt: &str,
    assistant_reply: &str,
) {
    if project_id == "standalone" {
        return;
    }
    let Ok(actor) = shared_write_actor_for_pool(state.registry.pool()) else {
        return;
    };
    let tid = tenant_id.to_string();
    let pid = project_id.to_string();
    let sid = session_id.to_string();
    let sid_log = sid.clone();
    let u_prose: String = user_prompt.chars().take(2400).collect();
    let a_prose: String = assistant_reply.chars().take(6000).collect();
    let now_ms = Utc::now().timestamp_millis();
    if let Err(err) = actor.try_enqueue_immediate(move |tx| {
        let owns_session: bool = tx
            .query_row(
                "SELECT 1 FROM chat_sessions cs
                 JOIN projects p ON p.id = cs.project_id
                 WHERE cs.id = ?1 AND cs.project_id = ?2 AND p.tenant_id = ?3",
                params![sid, pid, tid],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if owns_session {
            let next_seq: i64 = tx.query_row(
                "SELECT COALESCE(MAX(seq_no), 0) + 1 FROM chat_messages WHERE session_id = ?1",
                params![sid],
                |r| r.get(0),
            )?;
            tx.execute(
                "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
                 VALUES (?1, ?2, ?3, 'user', ?4, ?5, ?6)",
                params![Uuid::new_v4().to_string(), tid, sid, u_prose, next_seq, now_ms],
            )?;
            tx.execute(
                "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
                 VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6)",
                params![Uuid::new_v4().to_string(), tid, sid, a_prose, next_seq + 1, now_ms + 1],
            )?;
        }
        Ok(())
    }) {
        eprintln!("[bot-fleet] failed enqueuing chat_messages write for session {sid_log}: {err}");
    }
}

struct BotFleetTelemetryParams<'a> {
    tenant_id: &'a str,
    project_id: &'a str,
    session_id: &'a str,
    adapter_kind: &'a str,
    model_family: &'a str,
    prompt_text: &'a str,
    output_text: &'a str,
    skill_trace: Option<&'a SkillTraceSummary>,
    react_trace: &'a [ReactTraceStep],
    cached_tokens: i64,
    latency_ms: i64,
    had_drift: bool,
    is_stateless_cli_probe: bool,
}

fn emit_bot_fleet_v39_telemetry(state: &DaemonAppState, p: BotFleetTelemetryParams<'_>) {
    let BotFleetTelemetryParams {
        tenant_id,
        project_id,
        session_id,
        adapter_kind,
        model_family,
        prompt_text,
        output_text,
        skill_trace,
        react_trace,
        cached_tokens,
        latency_ms,
        had_drift,
        is_stateless_cli_probe,
    } = p;
    let tok_in = domain::token_budget::count_exact_bpe_tokens(prompt_text) as i64;
    let tok_out = domain::token_budget::count_exact_bpe_tokens(output_text) as i64;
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
    record_context_assembly_telemetry_nonblocking(
        state.registry.pool(),
        tenant_id,
        project_id,
        prompt_text,
        skill_trace,
        latency_ms,
    );
    let cache_bp = if !is_stateless_cli_probe && tok_in > 0 {
        ((cached_tokens.saturating_mul(10_000)) / tok_in).clamp(0, 10_000)
    } else {
        0
    };
    record_harness_usage_events_nonblocking(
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
    );
}

/// Extracts an explicit fenced ```tool_call { "tool": "...", "args": {...} } ``` request emitted by the LLM.
fn extract_react_tool_call(raw: &str) -> Option<(String, serde_json::Value)> {
    let lower = raw.to_ascii_lowercase();
    let start_marker = lower.find("```tool_call")?;
    let after = &raw[start_marker + "```tool_call".len()..];
    let nl = after.find('\n')?;
    let body = &after[nl + 1..];
    let end = body.find("```")?;
    let json_str = body[..end].trim();
    let parsed: serde_json::Value = serde_json::from_str(json_str).ok()?;
    let tool = parsed.get("tool")?.as_str()?.trim().to_string();
    let args = match parsed.get("args").cloned() {
        Some(val) if !val.is_null() => val,
        _ => serde_json::json!({}),
    };
    Some((tool, args))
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
    let trimmed_pid = project_id.trim();
    let Some(st) = skill_trace else {
        return;
    };
    if trimmed_pid.is_empty() || trimmed_pid == "standalone" {
        return;
    }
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
                'MarketingWeb', 'short', 'ProfileA_Frontier', 'frontier_full', ?5,
                ?6, ?7, 0, ?8,
                ?9, ?9, 0, 'atomic_complete',
                '{}', ?10, ?11
             )",
            params![
                id, tid, pid, req_fp, prefix_sha, static_tok, dyn_tok, total_tok, src_cnt, lat,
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
) -> String {
    if !DESIGN_CRAFT_REACT_TOOLS
        .iter()
        .any(|(name, _, _)| *name == tool_name)
    {
        return format!("{{\"error\":\"unsupported_tool\",\"tool\":\"{tool_name}\"}}");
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
    let mut cmd = std::process::Command::new("node");
    cmd.env_clear();
    if let Ok(path_env) = std::env::var("PATH") {
        cmd.env("PATH", path_env);
    }
    if let Ok(home_env) = std::env::var("HOME") {
        cmd.env("HOME", home_env);
    }
    cmd.current_dir(&repo_root)
        .arg(&cli_script)
        .arg("run")
        .arg(tool_name)
        .arg("--root")
        .arg(effective_root)
        .arg("--input")
        .arg(input_json);
    match cmd.output() {
        Ok(out) if out.status.success() => {
            let txt = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if txt.is_empty() {
                "{\"ok\":true}".to_string()
            } else {
                txt
            }
        }
        Ok(out) => {
            let stderr_s = String::from_utf8_lossy(&out.stderr);
            serde_json::json!({
                "error": "design_craft_tool_failed",
                "tool": tool_name,
                "exitCode": out.status.code(),
                "detail": stderr_s.chars().take(240).collect::<String>()
            })
            .to_string()
        }
        Err(e) => serde_json::json!({
            "error": "design_craft_spawn_failed",
            "tool": tool_name,
            "detail": e.to_string()
        })
        .to_string(),
    }
}

/// Executes a single deterministic ReAct tool call requested by the LLM.
fn execute_react_tool(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
    principal_role: &str,
    tool_name: &str,
    args: &serde_json::Value,
) -> (String, Vec<serde_json::Value>) {
    use super::mcp_sqlite_backend::SqliteMcpWorkspaceBackend;
    use mcp_gateway::McpWorkspaceBackend;

    let canonical_tool_name = mcp_gateway::catalog::canonical_mcp_tool_name(tool_name);
    if let Ok(conn) = state.registry.pool().connection() {
        match conn
            .query_row(
                "SELECT enabled FROM mcp_tool_policies WHERE tenant_id = ?1 AND tool_name = ?2 LIMIT 1",
                params![tenant_id, canonical_tool_name],
                |r| r.get::<_, i64>(0),
            )
            .optional()
        {
            Ok(Some(0)) => {
                return (
                    serde_json::json!({
                        "code": "TOOL_DISABLED",
                        "error": "TOOL_DISABLED",
                        "tool": tool_name,
                        "canonicalTool": canonical_tool_name,
                        "message": format!("Tool '{tool_name}' is currently disabled in MCP policy settings.")
                    })
                    .to_string(),
                    Vec::new(),
                );
            }
            Ok(_) => {}
            Err(e) => {
                eprintln!("[bot-fleet] mcp_tool_policies check failed for {canonical_tool_name}: {e}");
            }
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
    .with_session_id(session_id.map(str::to_string));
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
        "de-catalog-lookup"
        | "de-chart-scaffold"
        | "de-diagram-scaffold"
        | "de-design-system-audit"
        | "qc-anti-slop-linter"
        | "de-design-loop"
        | "de-detect-3d"
        | "de-tokens-oklch"
        | "de-prep-media" => (
            run_design_craft_cli_tool(state, tool_name, args),
            Vec::new(),
        ),
        other => (
            format!("{{\"error\":\"unsupported_tool\",\"tool\":\"{other}\"}}"),
            Vec::new(),
        ),
    }
}

const MAX_REACT_ROUNDS: u8 = 8;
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
         6. APP ARCHITECTURE & DOMAIN SKETCH PERSISTENCE: Group nodes by explicit `featureGroup` (separating global `settings` like API Keys / CLI Bridge from shared `brand-assets` and core per-project flows; use distinct `portalKey` when designing multi-portal apps; pass `replaceExisting: true` when reorganizing), and ALWAYS persist real domain-authentic HTML wireframes for primary screens via `cowok_screen_studio(action=\"batch_upsert_screens\")`. When calling `cowok_screen_studio`, `nodeId` MUST match an EXACT `screenKey` listed in `[LIVE_PROJECT_OBSERVATION]`, every navigation button `data-cowok-nav=\"<targetScreenKey>\"` MUST match the node's `outgoing=[...]` DAG targets 1:1 (do NOT invent aliases or undocumented jumps to `settings` from workspace pages), and EVERY screen MUST include all 4 states (`data-cowok-tab=\"default|loading|empty|error\"` + matching `data-cowok-tab-panel`). If `[TOOL_OBSERVATION]` reports `parityAudit.allPassed == false`, immediately self-heal by calling `cowok_screen_studio` again with exact keys/CTAs/states before answering.\n\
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
         6. APP ARCHITECTURE & DOMAIN SKETCH PERSISTENCE: Group nodes by explicit `featureGroup` (separating global `settings` like API Keys / CLI Bridge from shared `brand-assets` and core per-project flows; use distinct `portalKey` when designing multi-portal apps; pass `replaceExisting: true` when reorganizing), and ALWAYS persist real domain-authentic HTML wireframes for primary screens via `cowok_screen_studio(action=\"batch_upsert_screens\")`. When calling `cowok_screen_studio`, `nodeId` MUST match an EXACT `screenKey` listed in `[LIVE_PROJECT_OBSERVATION]`, every navigation button `data-cowok-nav=\"<targetScreenKey>\"` MUST match the node's `outgoing=[...]` DAG targets 1:1 (do NOT invent aliases or undocumented jumps to `settings` from workspace pages), and EVERY screen MUST include all 4 states (`data-cowok-tab=\"default|loading|empty|error\"` + matching `data-cowok-tab-panel`). If `[TOOL_OBSERVATION]` reports `parityAudit.allPassed == false`, immediately self-heal by calling `cowok_screen_studio` again with exact keys/CTAs/states before answering.\n\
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
    while let Some(idx) = rest.find("```tool_call") {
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
    if !trimmed.starts_with("```tool_call")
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

fn wrap_agy_stream_json_prompt(text: &str, disable_react_tools: bool) -> String {
    let wrapped = if disable_react_tools {
        format!(
            "[HEADLESS_DIRECT_SYNTHESIS] Do NOT invoke IDE filesystem, terminal shell, host browser tools, or emit ```tool_call``` blocks. Answer directly in the exact requested output format.\n\n{text}"
        )
    } else {
        format!(
            "[HEADLESS_WORKBENCH_MODE] Do NOT invoke IDE filesystem, terminal shell, or host browser tools. For `cowok-design` workspace actions (discovering 24 design lessons / 134 design systems / craft-recipes / references, calling `de-chart-scaffold` / `de-diagram-scaffold` / `de-design-system-audit`, reading brief/context, or saving prototype screens), emit ```tool_call\\n{{\"tool\":\"...\",\"args\":{{}}}}\\n``` blocks per `[REACT_TOOL_CONTRACT]` and wait for `[TOOL_OBSERVATION]`.\n\n{text}"
        )
    };
    format!(
        "{}\n",
        serde_json::json!({
            "event": "user",
            "message": { "content": wrapped }
        })
    )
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
    request_id: String,
) -> Response {
    let Ok(_permit) = byos_concurrency_semaphore().try_acquire_owned() else {
        record_daemon_crash_nonblocking(
            state.registry.pool(),
            "BOT_FLEET_CONCURRENCY_SATURATED",
            "BYOS execution concurrency limit reached",
            &format!("adapter={chosen_adapter}"),
        );
        let mut resp = error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            "BYOS execution concurrency limit reached; retry shortly",
            None,
            Some(
                serde_json::json!({ "reason": "CONCURRENCY_SATURATED", "maxConcurrent": MAX_CONCURRENT_BYOS_EXECUTIONS }),
            ),
            request_id,
        );
        resp.headers_mut()
            .insert("retry-after", "5".parse().expect("valid retry-after"));
        return resp;
    };
    let st_acct = state.clone();
    let tid_acct = tenant_id.to_string();
    let adapter_acct = chosen_adapter.clone();
    let active_byos_account = tokio::task::spawn_blocking(move || {
        load_active_byos_account_for_adapter(&st_acct, &tid_acct, &adapter_acct)
    })
    .await
    .ok()
    .flatten();

    let sem_profile_key = active_byos_account
        .as_ref()
        .map(|a| a.profile_key.as_str())
        .unwrap_or("default");
    let adapter_sem = byos_per_adapter_semaphore(tenant_id, sem_profile_key, &chosen_adapter);
    let _adapter_permit = match tokio::time::timeout(
        std::time::Duration::from_millis(timeout_ms.min(5000)),
        adapter_sem.acquire_owned(),
    )
    .await
    {
        Ok(Ok(p)) => p,
        _ => {
            record_daemon_crash_nonblocking(
                state.registry.pool(),
                "BYOS_ADAPTER_SERIAL_BUSY",
                "BYOS per-adapter semaphore starved after 5000ms",
                &format!("adapter={chosen_adapter}"),
            );
            let mut resp = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "BYOS local CLI adapter is busy with an active request for this tenant profile (concurrency=1 compliance guard); retry shortly",
                Some("adapterId".to_string()),
                Some(serde_json::json!({ "reason": "BYOS_ADAPTER_SERIAL_BUSY", "adapterId": chosen_adapter })),
                request_id,
            );
            resp.headers_mut()
                .insert("retry-after", "3".parse().expect("valid retry-after"));
            return resp;
        }
    };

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
    let mut active_prompt = prompt;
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
                }
            }
        }
        if !disable_react_tools {
            active_prompt.push_str(build_autonomous_react_contract(full_web_mode));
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
        let discovery = tokio::task::spawn_blocking(move || {
            super::doctor_usage::discover_live_models_for_cli_with_profile(
                &adapter_for_models,
                Some(&tid_for_models),
                pk_for_models.as_deref(),
            )
        })
        .await;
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
    let live_scope = super::bot_fleet_stream::live_scope_key(tenant_id, project_id, &session_id);
    let max_rounds = if enable_react { MAX_REACT_ROUNDS } else { 1 };
    let mut last_pgid_reaped = false;
    let mut last_timed_out = false;
    let mut forced_final_synthesis_used = false;
    let mut last_round_ran_tool = false;
    let mut raw_text_owned = String::new();
    let mut verified_preview_html: Option<String> = None;

    let mut agy_conversation_id: Option<String> = None;
    let mut agy_pending_delta_prompt: Option<String> = None;
    let mut agy_resume_disabled = false;

    'round_loop: for round in 0..max_rounds {
        let elapsed_ms = loop_start.elapsed().as_millis() as u64;
        let remaining_ms = total_budget_ms.saturating_sub(elapsed_ms);
        let mut is_forced_final_round = false;
        if round > 0 {
            if !forced_final_synthesis_used
                && last_round_ran_tool
                && remaining_ms <= FINAL_SYNTHESIS_RESERVE_MS + 20_000
                && remaining_ms >= 5_000
            {
                forced_final_synthesis_used = true;
                is_forced_final_round = true;
                let final_directive = "[FINAL_SYNTHESIS_REQUIRED] Do NOT emit any ```tool_call``` block. Summarize clearly in the user's language: (1) exactly which specs, userflow nodes, or screens were saved/updated in this turn, (2) which waves or tasks remain next, and (3) one clear next prompt the user can reply with to continue.";
                active_prompt.push_str("\n\n");
                active_prompt.push_str(final_directive);
                agy_pending_delta_prompt = Some(final_directive.to_string());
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
            && round > 0
            && !agy_resume_disabled
            && agy_conversation_id.is_some()
            && agy_pending_delta_prompt.is_some();

        let (output, parsed_agy_response, agy_err) = loop {
            let resume_cid = if try_resume {
                agy_conversation_id.clone()
            } else {
                None
            };
            let transport_prompt = if chosen_adapter == "agy" {
                if resume_cid.is_some() {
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
                spec.args.push("--resume".to_string());
                spec.args.push(cid.clone());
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
            let active_profile_key = active_byos_account
                .as_ref()
                .map(|acc| acc.profile_key.as_str())
                .unwrap_or("default");
            if let Some(home_dir) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
                let normalized_tid = tenant_id.trim();
                let is_non_default_tenant =
                    !normalized_tid.is_empty() && normalized_tid != "local-default";
                if is_non_default_tenant
                    && active_profile_key == "default"
                    && matches!(chosen_adapter.as_str(), "agy" | "claude" | "codex")
                {
                    match bot_fleet::ensure_default_tenant_profile_dir(
                        &home_dir,
                        normalized_tid,
                        &chosen_adapter,
                    ) {
                        Ok(tenant_home) => {
                            let val = tenant_home.to_string_lossy().to_string();
                            let env_k = match chosen_adapter.as_str() {
                                "claude" => "CLAUDE_CONFIG_DIR",
                                "codex" => "CODEX_HOME",
                                _ => "HOME",
                            };
                            spec.extra_env
                                .push((env_k.to_string(), Zeroizing::new(val.clone())));
                            spec.extra_env
                                .push(("HOME".to_string(), Zeroizing::new(val)));
                        }
                        Err(e) => {
                            return error_response(
                                StatusCode::FORBIDDEN,
                                "BYOS_PROFILE_ISOLATION_FAILED",
                                &format!("Failed isolating default tenant CLI directory: {e}"),
                                Some("tenantId".to_string()),
                                None,
                                request_id,
                            );
                        }
                    }
                } else if let Ok(Some((env_k, env_v))) =
                    bot_fleet::runtime_profile_env_override_for_tenant(
                        &home_dir,
                        tenant_id,
                        &chosen_adapter,
                        active_profile_key,
                    )
                {
                    spec.extra_env
                        .push((env_k.to_string(), Zeroizing::new(env_v)));
                }
            }

            let round_session_id = if round == 0 {
                session_id.clone()
            } else if resume_cid.is_some() {
                format!("{session_id}-r{round}-res")
            } else {
                format!("{session_id}-r{round}")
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
            let output =
                match PgidProcessSupervisor::execute_ephemeral(round_session_id, spec).await {
                    Ok(out) => out,
                    Err(e) => {
                        if resume_cid.is_some() {
                            agy_resume_disabled = true;
                            agy_conversation_id = None;
                            try_resume = false;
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

            if chosen_adapter == "agy" {
                if let Some(cid) = extract_agy_conversation_id(&output.stdout) {
                    agy_conversation_id = Some(cid);
                }
            }
            let (parsed_agy_response, agy_err) = if chosen_adapter == "agy" {
                parse_agy_stream_json_output(&output.stdout)
            } else {
                (None, None)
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
                try_resume = false;
                continue;
            }
            break (output, parsed_agy_response, agy_err);
        };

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
                    adapter_kind: &chosen_adapter,
                    model_family: resolved_model_id.as_deref().unwrap_or("agy"),
                    prompt_text: &active_prompt,
                    output_text: "",
                    skill_trace: skill_trace.as_ref(),
                    react_trace: &react_trace,
                    cached_tokens: 0,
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
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "UPSTREAM_PROVIDER_ERROR",
                "BYOS CLI adapter 'agy' returned no assistant response before exiting",
                Some("adapterId".to_string()),
                Some(serde_json::json!({
                    "reason": "BYOS_CLI_EMPTY_RESPONSE",
                    "adapterId": chosen_adapter,
                    "exitCode": output.exit_code,
                    "durationMs": output.duration_ms,
                    "conversationId": agy_conversation_id,
                    "skillTrace": skill_trace,
                })),
                request_id,
            );
        }

        let round_text = parsed_agy_response.unwrap_or_else(|| {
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

        if enable_react && !is_forced_final_round && round + 1 < max_rounds {
            if let Some((tool_name, tool_args)) = extract_react_tool_call(&round_text) {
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
                let mut ev_start =
                    build_live_stream_ev("step.tool_start", &execution_id, &session_id, project_id);
                ev_start.tool_name = Some(tool_name.clone());
                ev_start.focus = Some(format!("Đang chạy {tool_name}..."));
                ev_start.summary = Some(format!("Invoke tool '{tool_name}'"));
                super::bot_fleet_stream::emit_live_event(&live_scope, ev_start);
                let t0_tool = std::time::Instant::now();
                let (tool_out, mut new_evts) = tokio::task::spawn_blocking(move || {
                    execute_react_tool(
                        &st_tool,
                        &tid_tool,
                        &pid_tool,
                        Some(sid_tool.as_str()),
                        &role_tool,
                        &tname_clone,
                        &tool_args,
                    )
                })
                .await
                .unwrap_or_else(|_| ("{\"error\":\"tool_worker_failed\"}".to_string(), Vec::new()));
                collected_ui_events.append(&mut new_evts);
                let tool_dur_ms = t0_tool.elapsed().as_millis() as u64;
                let obs_summary = humanize_tool_observation(&tool_name, &tool_out)
                    .unwrap_or_else(|| OBSERVATION_ERROR_SUMMARY.to_string());
                let mut ev_end =
                    build_live_stream_ev("step.tool_end", &execution_id, &session_id, project_id);
                ev_end.tool_name = Some(tool_name.clone());
                ev_end.duration_ms = Some(tool_dur_ms);
                ev_end.summary = Some(obs_summary.clone());
                super::bot_fleet_stream::emit_live_event(&live_scope, ev_end);
                react_trace.push(ReactTraceStep {
                    step: step_idx.saturating_add(1),
                    phase: "observation".to_string(),
                    tool_name: Some(tool_name),
                    summary: obs_summary,
                    duration_ms: tool_dur_ms,
                });
                let remaining_after_tool =
                    total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
                let next_hint = if round + 2 >= max_rounds
                    || remaining_after_tool <= FINAL_SYNTHESIS_RESERVE_MS + 35_000
                {
                    "This is your final synthesis round. Do NOT emit another tool_call. Summarize cleanly in the user's language: (1) which specs, userflow nodes, or screens were saved/updated, (2) which waves/tasks remain next, and (3) one clear prompt the user can send to continue."
                } else {
                    "You may call one more `cowok_*` tool if needed, or synthesize your final natural-language answer with clear progress and next steps."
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
                    tool_out.chars().take(4000).collect::<String>(),
                    next_hint,
                    steer_tail
                );
                active_prompt.push_str("\n\n");
                active_prompt.push_str(&delta_msg);
                agy_pending_delta_prompt = Some(delta_msg);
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
                && total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64) > 25_000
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
                agy_pending_delta_prompt = Some(delta_msg);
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
                        > 25_000
                {
                    let delta_msg = format!(
                        "[PREVIEW_SANITIZER_FEEDBACK]\nYour HTML prototype failed Live Preview sanitization: {}.\nRemove forbidden constructs/tags (no `<script>`, no `on*`, keep valid semantic SVG/CSS) and emit your fixed complete response now.",
                        vs.summary
                    );
                    active_prompt.push_str("\n\n");
                    active_prompt.push_str(&delta_msg);
                    agy_pending_delta_prompt = Some(delta_msg);
                    continue;
                }
            }
            verified_preview_html = preview_opt;
        }
        break;
    }

    let safe_reply_raw = sanitize_raw_tool_call_only_reply(&raw_text_owned, &react_trace);
    let norm = PostExecutionNormalizer::normalize(&safe_reply_raw);
    let byos_elapsed_ms = loop_start.elapsed().as_millis() as u64;
    let byos_had_drift = last_timed_out || norm.normalized_content.trim().is_empty();
    emit_bot_fleet_v39_telemetry(
        state,
        BotFleetTelemetryParams {
            tenant_id,
            project_id,
            session_id: &session_id,
            adapter_kind: &chosen_adapter,
            model_family: resolved_model_id.as_deref().unwrap_or(&chosen_adapter),
            prompt_text: &active_prompt,
            output_text: &norm.normalized_content,
            skill_trace: skill_trace.as_ref(),
            react_trace: &react_trace,
            cached_tokens: 0,
            latency_ms: byos_elapsed_ms as i64,
            had_drift: byos_had_drift,
            is_stateless_cli_probe: false,
        },
    );
    if persist_history {
        persist_bot_fleet_turn_to_session_messages(
            state,
            tenant_id,
            project_id,
            &session_id,
            &raw_user_prompt,
            &norm.normalized_content,
        );
    }
    let mut ev_delta = build_live_stream_ev("text.delta", &execution_id, &session_id, project_id);
    ev_delta.delta = Some(norm.normalized_content.clone());
    super::bot_fleet_stream::emit_live_event(&live_scope, ev_delta);
    let mut ev_done =
        build_live_stream_ev("turn.completed", &execution_id, &session_id, project_id);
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
            Ok(tid) => (tid, project_id.to_string()),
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
    let live_scope =
        super::bot_fleet_stream::live_scope_key(&tenant_id, &resolved_project_id, &safe_session_id);

    // Compile 2-breakpoint progressive skill context (Tier-1 index + Tier-2 JIT SKILL.md + Tier-3 refs + SQLite history)
    // upfront so BOTH BYOS CLI and BYOK HTTP lanes benefit from UnifiedSkillCatalog and emit skillTrace telemetry.
    let state_meta = state.clone();
    let tid_meta = tenant_id.clone();
    let pid_meta = resolved_project_id.clone();
    let sid_meta = safe_session_id.clone();
    let prompt_meta = prompt.to_string();
    let raw_user_prompt = prompt.to_string();
    let disable_react_tools = should_disable_react_tools(req.tool_mode.as_deref(), prompt);
    let persist_history = req.persist_history.unwrap_or(false);
    let routing_intent = plugin_host::UnifiedSkillCatalog::extract_routing_intent(prompt);
    let computed_phase = infer_turn_phase(&routing_intent).to_string();

    let (
        model_registry,
        cache_hints,
        compiled_zone2_dynamic,
        compiled_byos_prompt,
        skill_trace,
        allow_cross_provider_failover,
    ) = match tokio::task::spawn_blocking(move || {
        let models = load_tenant_model_registry(&state_meta, &tid_meta);
        let history =
            load_session_conversation_history(&state_meta, &tid_meta, &pid_meta, &sid_meta);
        let allow_cross =
            super::decision::load_cross_provider_failover_pref(&state_meta, &tid_meta, &pid_meta);
        let (catalog_sha, compiled, trace) = compile_orchestrator_turn_prompt_with_trace(
            &state_meta,
            &tid_meta,
            &pid_meta,
            &prompt_meta,
            history,
        );
        let zone2_dynamic = compiled.zone2_dynamic_tail.clone();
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
            byos_full,
            Some(trace),
            allow_cross,
        )
    })
    .await
    {
        Ok(tuple) => {
            if let Some(ref tr) = tuple.4 {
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
                None,
                false,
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
        let byos_payload = if chosen_adapter == "echo-test" {
            prompt.to_string()
        } else if chosen_adapter == "agy" {
            // `agy` carries its own 24K system prompt; send the lean JIT Tier-2/3 dynamic tail
            // without duplicating redundant static [TOOL_SCHEMAS] so Neon-High completes swiftly.
            compiled_zone2_dynamic.clone()
        } else {
            compiled_byos_prompt
        };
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
                    let byos_payload = if chosen_adapter == "echo-test" {
                        prompt.to_string()
                    } else if chosen_adapter == "agy" {
                        compiled_zone2_dynamic.clone()
                    } else {
                        compiled_byos_prompt
                    };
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
                let byos_payload = if chosen_adapter == "echo-test" {
                    prompt.to_string()
                } else if chosen_adapter == "agy" {
                    compiled_zone2_dynamic.clone()
                } else {
                    compiled_byos_prompt
                };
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

    let router = ByokGatewayRouter::new(gateway_cooldowns())
        .with_cross_provider_failover(allow_cross_provider_failover)
        .with_model_registry(model_registry);
    let mut react_trace: Vec<ReactTraceStep> = Vec::new();
    let mut collected_ui_events: Vec<serde_json::Value> = Vec::new();
    let mut active_zone2 = compiled_zone2_dynamic;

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
    let mut total_duration_ms = 0u64;
    let mut final_res: Option<bot_fleet::ByokExecutionResult> = None;
    let mut verified_preview_html: Option<String> = None;
    let mut last_err: Option<BotFleetError> = None;
    let mut forced_final_synthesis_used = false;
    let mut last_round_ran_tool = false;
    let byok_max_rounds = if disable_react_tools {
        1
    } else {
        MAX_REACT_ROUNDS
    };

    for round in 0..byok_max_rounds {
        let remaining_ms = timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
        let mut is_forced_final_round = false;
        if round > 0 {
            if !forced_final_synthesis_used
                && last_round_ran_tool
                && remaining_ms <= FINAL_SYNTHESIS_RESERVE_MS + 20_000
                && remaining_ms >= 8_000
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
            .execute_with_failover_and_options(
                &tenant_id,
                &active_zone2,
                effective_provider_id.as_deref(),
                cleaned_model_id.as_deref(),
                &creds,
                turn_timeout,
                Some(&cache_hints),
                req.reasoning_effort.as_deref(),
            )
            .await
        {
            Ok(res) => {
                total_duration_ms = total_duration_ms.saturating_add(res.duration_ms);
                if !is_forced_final_round && round + 1 < byok_max_rounds {
                    if let Some((tool_name, tool_args)) = extract_react_tool_call(&res.raw_content)
                    {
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
                        let (tool_out, mut new_evts) = tokio::task::spawn_blocking(move || {
                            execute_react_tool(
                                &st_tool,
                                &tid_tool,
                                &pid_tool,
                                Some(sid_tool.as_str()),
                                &role_tool,
                                &tname_clone,
                                &tool_args,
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
                            tool_name: Some(tool_name),
                            summary: obs_summary,
                            duration_ms: tool_dur_ms,
                        });
                        let remaining_after_tool =
                            timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
                        let next_hint = if round + 2 >= byok_max_rounds
                            || remaining_after_tool <= FINAL_SYNTHESIS_RESERVE_MS + 20_000
                        {
                            "This is your final synthesis round. Now synthesize your final response cleanly without emitting another tool_call."
                        } else {
                            "You may call one more tool if needed, or synthesize your final natural-language answer with an HTML5 ```html ... ``` prototype."
                        };
                        let steer_tail = drain_checkpoint_steers_for_round(
                            &live_scope,
                            &execution_id,
                            &safe_session_id,
                            &resolved_project_id,
                        )
                        .map(|s| format!("\n\n{s}"))
                        .unwrap_or_default();
                        active_zone2.push_str(&format!(
                            "\n\n[TOOL_OBSERVATION round={}]\n{}\n\n{}{}",
                            round + 1,
                            tool_out.chars().take(4000).collect::<String>(),
                            next_hint,
                            steer_tail
                        ));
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
                            && round + 1 < MAX_REACT_ROUNDS
                            && timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                                > 20_000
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
                            && round + 1 < MAX_REACT_ROUNDS
                            && timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64)
                                > 20_000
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
            let safe_content = sanitize_raw_tool_call_only_reply(&res.raw_content, &react_trace);
            let norm = PostExecutionNormalizer::normalize(&safe_content);
            let final_dur = total_duration_ms.max(res.duration_ms);
            emit_bot_fleet_v39_telemetry(
                &state,
                BotFleetTelemetryParams {
                    tenant_id: &tenant_id,
                    project_id: &resolved_project_id,
                    session_id: &safe_session_id,
                    adapter_kind: &format!("byok:{}", res.provider_id),
                    model_family: &res.model_id,
                    prompt_text: &active_zone2,
                    output_text: &norm.normalized_content,
                    skill_trace: skill_trace.as_ref(),
                    react_trace: &react_trace,
                    cached_tokens: res.cache_telemetry.cache_read_tokens as i64,
                    latency_ms: final_dur as i64,
                    had_drift: norm.normalized_content.trim().is_empty(),
                    is_stateless_cli_probe: false,
                },
            );
            if persist_history {
                persist_bot_fleet_turn_to_session_messages(
                    &state,
                    &tenant_id,
                    &resolved_project_id,
                    &safe_session_id,
                    &raw_user_prompt,
                    &norm.normalized_content,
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
                "turn.completed",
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
                    pgid_reaped: false,
                    timed_out: false,
                    duration_ms: final_dur,
                    executed_at: Utc::now().timestamp_millis(),
                    skill_trace,
                    react_trace,
                    ui_events: collected_ui_events,
                    preview_html: verified_preview_html,
                },
                request_id,
            )
        }
        None => {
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

/// Canonical Axum sub-router for Story 11.1 (`POST /api/v1/bot-fleet/execute`, `GET /api/v1/bot-fleet/providers/status`).
/// Merge inside `crates/harness-daemon/src/routes/legacy_router.rs` under `build_protected_legacy_router`.
pub fn build_bot_fleet_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/bot-fleet/execute", post(handle_bot_fleet_execute))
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
        tool_name: None,
        summary: None,
        delta: None,
        duration_ms: None,
        activated_skills: None,
        steer_ids: None,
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
}
