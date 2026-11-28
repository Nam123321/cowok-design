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
use tokio::sync::Semaphore;
use uuid::Uuid;
use zeroize::Zeroizing;

use super::chat_cas_storage::default_project_id_for_tenant;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::models_registry::load_tenant_model_registry;
use super::orchestrator::{
    compile_orchestrator_turn_prompt_with_trace, load_session_conversation_history,
    SkillTraceSummary,
};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, FlowPrincipal, LegacyAuthKind, VerifiedLegacyIngress,
};
use crate::vault::VaultStore;

const MAX_EXECUTE_BODY_BYTES: usize = 262_144;
const MAX_PROMPT_LEN: usize = 120_000;
const MIN_TIMEOUT_MS: u64 = 500;
const MAX_TIMEOUT_MS: u64 = 180_000;
const DEFAULT_TIMEOUT_MS: u64 = 180_000;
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
fn byos_per_adapter_semaphore(adapter_id: &str) -> Arc<Semaphore> {
    static MAP: OnceLock<std::sync::Mutex<BTreeMap<String, Arc<Semaphore>>>> = OnceLock::new();
    let map = MAP.get_or_init(|| std::sync::Mutex::new(BTreeMap::new()));
    let key = adapter_id.trim().to_ascii_lowercase();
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

fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

fn error_response(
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

fn ok_response<T: Serialize>(data: T, request_id: String) -> Response {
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
fn resolve_principal<'a>(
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

fn require_write_role(principal: &FlowPrincipal, request_id: &str) -> Result<(), Response> {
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

fn verify_project_access(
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

/// Loads tenant-scoped BYOK credentials strictly allowlisted to `CANONICAL_BYOK_PROVIDERS`
/// from both encrypted `VaultStore` (`0o600`) and in-memory `RamVaultStore` (`ram_only`).
pub(crate) fn load_tenant_byok_credentials(
    state: &DaemonAppState,
    tenant_id: &str,
) -> (Vec<ByokCredential>, Vec<String>) {
    let ws_root = state.registry.pool().workspace_root();
    let store = VaultStore::from_workspace_root(ws_root);
    let mut endpoints: BTreeMap<String, (Option<String>, Option<String>)> = BTreeMap::new();
    let mut configured_names: Vec<String> = Vec::new();

    if let Ok(conn) = state.registry.pool().connection() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT provider_id, endpoint_url, model_id, credential_ref
             FROM agent_settings
             WHERE tenant_id = ?1",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            }) {
                for row in rows.flatten() {
                    let (pid, ep, model, cred_ref) = row;
                    let canon = canonical_provider_id(&pid);
                    if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
                        continue;
                    }
                    let ep_opt = (!ep.trim().is_empty()).then(|| ep.trim().to_string());
                    let model_opt = (!model.trim().is_empty()).then(|| model.trim().to_string());
                    if !cred_ref.trim().is_empty() || (canon == "byos" && ep_opt.is_some()) {
                        configured_names.push(canon.clone());
                    }
                    endpoints.insert(canon, (ep_opt, model_opt));
                }
            }
        }
    }

    let mut dedup_creds: BTreeMap<String, ByokCredential> = BTreeMap::new();
    let scoped_prefix = format!("tenant::{}::", tenant_id.trim());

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
            let canon = canonical_provider_id(&raw_provider);
            if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
                continue;
            }
            let (ep_opt, model_opt) = endpoints.get(&canon).cloned().unwrap_or((None, None));
            configured_names.push(canon.clone());
            dedup_creds.insert(
                canon.clone(),
                ByokCredential {
                    provider_id: canon,
                    api_key: Zeroizing::new(trimmed_secret.to_string()),
                    endpoint_url: ep_opt,
                    model_id: model_opt,
                },
            );
        }
    }

    // 2. Merge RAM-only vault secrets (`ram_only` vault mode) with same strict allowlist & canonicalization
    for (raw_provider, secret_val) in state.ram_vault.list_tenant_secrets(tenant_id) {
        let trimmed_secret = secret_val.trim();
        if trimmed_secret.is_empty() {
            continue;
        }
        let canon = canonical_provider_id(&raw_provider);
        if !CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
            continue;
        }
        let (ep_opt, model_opt) = endpoints.get(&canon).cloned().unwrap_or((None, None));
        configured_names.push(canon.clone());
        dedup_creds.insert(
            canon.clone(),
            ByokCredential {
                provider_id: canon,
                api_key: Zeroizing::new(trimmed_secret.to_string()),
                endpoint_url: ep_opt,
                model_id: model_opt,
            },
        );
    }

    // 3. Include BYOS custom gateway when configured with explicit endpointUrl (even without bearer token)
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

    configured_names.sort();
    configured_names.dedup();
    (dedup_creds.into_values().collect(), configured_names)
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

/// Reads active project hidden specs (`01_PROJECT_BRIEF`, `02_BRAND_IDENTITY`) and 2D DAG node titles
/// from SQLite so the ReAct loop starts grounded in real project truth.
fn observe_project_state_and_specs(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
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

    let mut specs_summary = Vec::new();
    let mut loaded_keys = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT spec_key, content_markdown FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2
         AND spec_key IN ('01_PRODUCT_BRIEF', '02_BRAND_IDENTITY')
         ORDER BY spec_key ASC",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for row in rows.flatten() {
                let trimmed = row.1.trim();
                if !trimmed.is_empty() {
                    loaded_keys.push(row.0.clone());
                    let excerpt: String = trimmed.chars().take(1600).collect();
                    specs_summary.push(format!("[HIDDEN_SPEC: {}]\n{}", row.0, excerpt));
                }
            }
        }
    }

    let mut node_titles = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT title, route_path FROM flow_nodes
         WHERE project_id = ?1
         ORDER BY rowid ASC LIMIT 12",
    ) {
        if let Ok(rows) = stmt.query_map(params![project_id], |r| {
            Ok((
                r.get::<_, String>(0).unwrap_or_default(),
                r.get::<_, String>(1).unwrap_or_default(),
            ))
        }) {
            for (title, route) in rows.flatten() {
                if !title.trim().is_empty() {
                    node_titles.push(format!("{title} ({route})"));
                }
            }
        }
    }

    let mut obs_block = String::new();
    if !specs_summary.is_empty() || !node_titles.is_empty() {
        obs_block.push_str("\n\n[LIVE_PROJECT_OBSERVATION]\n");
        if !node_titles.is_empty() {
            obs_block.push_str(&format!(
                "Active 2D DAG Screens ({}): {}\n",
                node_titles.len(),
                node_titles.join(", ")
            ));
        }
        if !specs_summary.is_empty() {
            obs_block.push_str(&specs_summary.join("\n\n"));
            obs_block.push('\n');
        }
    }

    let summary = format!(
        "Loaded {} hidden specs ({}) and {} DAG screens from SQLite",
        loaded_keys.len(),
        if loaded_keys.is_empty() {
            "none".to_string()
        } else {
            loaded_keys.join(", ")
        },
        node_titles.len()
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
    let args = parsed
        .get("args")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({}));
    Some((tool, args))
}

/// Executes a single deterministic ReAct tool call requested by the LLM.
fn execute_react_tool(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    tool_name: &str,
    args: &serde_json::Value,
) -> (String, Vec<serde_json::Value>) {
    use mcp_gateway::McpWorkspaceBackend;
    use super::mcp_sqlite_backend::SqliteMcpWorkspaceBackend;

    let backend = SqliteMcpWorkspaceBackend::new(
        std::sync::Arc::clone(&state.registry),
        state.registry.pool().workspace_root(),
        tenant_id,
        (project_id != "standalone").then(|| project_id.to_string()),
    );
    if backend.handles_tool(tool_name) {
        return match backend.call_tool(tool_name, args, None) {
            Ok((payload, _summary, ui_events)) => (payload.to_string(), ui_events),
            Err(err) => (
                serde_json::to_string(&err).unwrap_or_else(|_| "{\"error\":\"mcp_tool_failed\"}".to_string()),
                Vec::new(),
            ),
        };
    }

    match tool_name {
        "get_app_state" | "read_hidden_spec" => {
            let (obs, _) = observe_project_state_and_specs(state, tenant_id, project_id);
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
        other => (
            format!("{{\"error\":\"unsupported_tool\",\"tool\":\"{other}\"}}"),
            Vec::new(),
        ),
    }
}

const MAX_REACT_ROUNDS: u8 = 4;

fn build_autonomous_react_contract() -> &'static str {
    "\n\n[REACT_TOOL_CONTRACT]\n\
     You are inside `cowok-design` with live workspace MCP tools (the user does NOT know tool names — invoke them proactively whenever helpful).\n\
     EAGER TOOLS (compact JSON):\n\
     - `cowok_discover`: {\"query\":\"landing|motion|taste|pricing|saas|canvas|dashboard\",\"category\":\"all|lessons|recipes|awesome-re|references|tools\",\"slug\":\"optional-slug\"}\n\
     - `cowok_project_context`: {\"includeSpecs\":true}\n\
     - `cowok_userflow_graph`: {\"action\":\"get|validate_closure|upsert\",\"nodes\":[{\"screenKey\":\"...\",\"title\":\"...\",\"nodeType\":\"screen|modal|condition|action\",\"routePath\":\"/...\"}],\"edges\":[{\"source\":\"<screenKey>\",\"target\":\"<screenKey>\",\"triggerEvent\":\"onClick...\"}]}\n\
     - `cowok_screen_studio`: {\"action\":\"list|get|upsert_screen\",\"nodeId\":\"...\",\"title\":\"...\",\"html\":\"<!DOCTYPE html>...\",\"kind\":\"page|modal|drawer|terminal\"}\n\
     - `cowok_brand_and_patterns`: {\"action\":\"get|launch_tournament|lock_ux_patterns\",\"selectedNavigation\":\"...\",\"patterns\":[...],\"prompt\":\"...\"}\n\
     DEFERRED / QC TOOLS: `cowok_qc_audit`, `cowok_export_and_specs`, `cowok_submit_feedback`, `audit_html_qc`, `list_skills`.\n\
     To call a tool before answering, emit a single block and STOP immediately to wait for `[TOOL_OBSERVATION]`:\n\
     ```tool_call\n{\"tool\":\"...\",\"args\":{...}}\n```\n\
     CREATIVE MOTION, PRIOR-ART & HTML5 CRAFT RULES:\n\
     1. Write crisp natural prose for humans first; put each `- ` bullet or `1.` numbered step on its own line (`\\n`). Never expose SSOT/OKLCH/WCAG/BYOS jargon in user-facing copy.\n\
     2. For flagship showcases, landing pages, or new app architectures, proactively invoke `cowok_discover` for BOTH design lessons/recipes (`08-web-motion-choreography-and-scroll`, `09-visual-signatures-svg-canvas-3d`) AND `awesome-re` / `references` prior-art inspirations before sketching or rendering.\n\
     3. Keep complete HTML5 prototypes concise (`<= 28 KiB`, ~450-600 lines max, single-line CSS rules, concise inline SVGs) inside one ```html ... ``` fenced block that MUST finish cleanly with `</html>` and closing ```` ``` ```` without truncation, zero `<script>`, zero inline `on*`.\n\
     4. Build expressive kinetic craft using `<div data-cowok-motion=\"scroll-progress\">`, hero `<canvas data-cowok-motion=\"constellation|aurora\">`, SVG animated data-flow `<svg data-cowok-motion=\"beam\">` (`<marker>` arrows + `stroke-dasharray`), `<section data-cowok-motion=\"tilt-3d\">` flagship stage, `<article data-cowok-motion=\"spotlight|glow-border\">` Bento cards, `reveal-up` / `stagger`, animated `counter` (`data-cowok-target`), `parallax`, seamless `marquee`, `tabs`, and `pricing-toggle` inside Warm Paper Light Mode (`--bg-canvas:#F7F5F0; --bg-surface:#FFFDFC; --text-primary:#081E3A; --text-secondary:#475569; --border-default:#E2DDD3; --action-primary:#0057FF; --action-agent:#E89A35`) unless Dark/Night requested, with `@media (max-width: 900px)` zero horizontal overflow."
}

fn is_unclosed_html_fence(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    let Some(idx) = lower.find("```html") else {
        return false;
    };
    let rest = &lower[idx + "```html".len()..];
    !rest.contains("</html>") || !rest.contains("```")
}

fn sanitize_raw_tool_call_only_reply(raw: &str, react_trace: &[ReactTraceStep]) -> String {
    let trimmed = raw.trim();
    if !trimmed.starts_with("```tool_call") {
        return raw.to_string();
    }
    let steps_note = react_trace
        .iter()
        .filter(|s| s.phase == "observation" && s.tool_name.as_deref() != Some("get_app_state+read_hidden_specs"))
        .map(|s| {
            format!(
                "- **{}**: {}",
                s.tool_name.as_deref().unwrap_or("tool"),
                s.summary.chars().take(160).collect::<String>()
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    if steps_note.is_empty() {
        "Tôi đã hoàn tất phân tích ngữ cảnh dự án. Hãy cho tôi biết bạn muốn đi sâu vào luồng màn hình hay phong cách thiết kế nào tiếp theo nhé.".to_string()
    } else {
        format!(
            "Tôi đã thực thi đồng bộ công cụ workspace cho dự án:\n{}\n\nHãy cho tôi biết bước tiếp theo bạn muốn triển khai chi tiết nhé.",
            steps_note
        )
    }
}

fn wrap_agy_stream_json_prompt(text: &str) -> String {
    let wrapped = format!(
        "[HEADLESS_WORKBENCH_MODE] Do NOT invoke IDE filesystem, terminal shell, or host browser tools. For `cowok-design` workspace actions (discovering 12 design lessons / motion recipes, reading brief/context, upserting 2D DAG screens, locking UX patterns, or saving prototype screens), emit ```tool_call\\n{{\"tool\":\"...\",\"args\":{{}}}}\\n``` blocks per `[REACT_TOOL_CONTRACT]` and wait for `[TOOL_OBSERVATION]`.\n\n{text}"
    );
    format!(
        "{}\n",
        serde_json::json!({
            "event": "user",
            "message": { "content": wrapped }
        })
    )
}

#[allow(clippy::too_many_arguments)]
async fn execute_byos_adapter(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    execution_id: String,
    session_id: String,
    chosen_adapter: String,
    model_id: Option<String>,
    reasoning_effort: Option<String>,
    prompt: String,
    timeout_ms: u64,
    skill_trace: Option<SkillTraceSummary>,
    request_id: String,
) -> Response {
    let Ok(_permit) = byos_concurrency_semaphore().try_acquire_owned() else {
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
    let adapter_sem = byos_per_adapter_semaphore(&chosen_adapter);
    let _adapter_permit = match tokio::time::timeout(
        std::time::Duration::from_millis(timeout_ms.min(5000)),
        adapter_sem.acquire_owned(),
    )
    .await
    {
        Ok(Ok(p)) => p,
        _ => {
            let mut resp = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "BYOS local CLI adapter is busy with an active single-user request (concurrency=1 compliance guard); retry shortly",
                Some("adapterId".to_string()),
                Some(serde_json::json!({ "reason": "BYOS_ADAPTER_SERIAL_BUSY", "adapterId": chosen_adapter })),
                request_id,
            );
            resp.headers_mut()
                .insert("retry-after", "3".parse().expect("valid retry-after"));
            return resp;
        }
    };

    let mut react_trace: Vec<ReactTraceStep> = Vec::new();
    let mut collected_ui_events: Vec<serde_json::Value> = Vec::new();
    let mut active_prompt = prompt;
    let enable_react = chosen_adapter != "echo-test";
    if enable_react {
        if project_id != "standalone" {
            let st_obs = state.clone();
            let tid_obs = tenant_id.to_string();
            let pid_obs = project_id.to_string();
            if let Ok((obs_block, obs_step)) = tokio::task::spawn_blocking(move || {
                observe_project_state_and_specs(&st_obs, &tid_obs, &pid_obs)
            })
            .await
            {
                react_trace.push(obs_step);
                if !obs_block.is_empty() {
                    active_prompt.push_str(&obs_block);
                }
            }
        }
        active_prompt.push_str(build_autonomous_react_contract());
    }

    let total_budget_ms = if chosen_adapter == "agy" {
        timeout_ms.max(240_000)
    } else {
        timeout_ms
    };
    let loop_start = std::time::Instant::now();
    let max_rounds = if enable_react { MAX_REACT_ROUNDS } else { 1 };
    let mut last_pgid_reaped = false;
    let mut last_timed_out = false;
    let mut raw_text_owned = String::new();
    let mut verified_preview_html: Option<String> = None;

    for round in 0..max_rounds {
        let elapsed_ms = loop_start.elapsed().as_millis() as u64;
        let remaining_ms = total_budget_ms.saturating_sub(elapsed_ms);
        if round > 0 && remaining_ms < 20_000 {
            break;
        }
        let round_timeout = if round == 0 {
            timeout_ms.min(total_budget_ms)
        } else {
            remaining_ms.max(20_000)
        };
        let transport_prompt = if chosen_adapter == "agy" {
            wrap_agy_stream_json_prompt(&active_prompt)
        } else {
            active_prompt.clone()
        };

        let mut spec = match CliAdapterRegistry::build_sandbox_spec(
            &chosen_adapter,
            transport_prompt,
            model_id.as_deref(),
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

        // Forward explicit reasoning effort using each official CLI's native documented flags
        if let Some(eff_raw) = reasoning_effort
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s != "auto" && s != "default")
        {
            match chosen_adapter.as_str() {
                "claude" if matches!(eff_raw.as_str(), "low" | "medium" | "high" | "xhigh" | "max") => {
                    spec.args.push("--effort".to_string());
                    spec.args.push(eff_raw);
                }
                "agy" if matches!(eff_raw.as_str(), "low" | "medium" | "high" | "xhigh" | "max") => {
                    let model_lower = model_id
                        .as_deref()
                        .unwrap_or("gemini-4-neon-high")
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

        let round_session_id = if round == 0 {
            session_id.clone()
        } else {
            format!("{session_id}-r{round}")
        };
        let output = match PgidProcessSupervisor::execute_ephemeral(round_session_id, spec).await {
            Ok(out) => out,
            Err(e) => {
                if round > 0 && !raw_text_owned.is_empty() {
                    break;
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

        let (parsed_agy_response, agy_err) = if chosen_adapter == "agy" {
            parse_agy_stream_json_output(&output.stdout)
        } else {
            (None, None)
        };
        if let Some(err_detail) = agy_err {
            if parsed_agy_response.is_none() {
                if round > 0 && !raw_text_owned.is_empty() {
                    react_trace.push(ReactTraceStep {
                        step: (react_trace.len() as u8).saturating_add(1),
                        phase: "verify".to_string(),
                        tool_name: Some("byos_agy".to_string()),
                        summary: format!("Round {} errored: {}", round + 1, err_detail.chars().take(180).collect::<String>()),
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

        let round_text = parsed_agy_response.unwrap_or_else(|| {
            if output.stdout.trim().is_empty() {
                output.stderr.clone()
            } else {
                output.stdout.clone()
            }
        });
        let norm_round = PostExecutionNormalizer::normalize(&round_text);
        if !output.timed_out && output.exit_code.is_some_and(|code| code != 0) && output.stdout.trim().is_empty() {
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
                norm_round.normalized_content.chars().take(480).collect::<String>()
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

        if enable_react && round + 1 < max_rounds {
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
                let tname_clone = tool_name.clone();
                let t0_tool = std::time::Instant::now();
                let (tool_out, mut new_evts) = tokio::task::spawn_blocking(move || {
                    execute_react_tool(&st_tool, &tid_tool, &pid_tool, &tname_clone, &tool_args)
                })
                .await
                .unwrap_or_else(|_| ("{\"error\":\"tool_worker_failed\"}".to_string(), Vec::new()));
                collected_ui_events.append(&mut new_evts);
                react_trace.push(ReactTraceStep {
                    step: step_idx.saturating_add(1),
                    phase: "observation".to_string(),
                    tool_name: Some(tool_name),
                    summary: tool_out.chars().take(240).collect(),
                    duration_ms: t0_tool.elapsed().as_millis() as u64,
                });
                let next_hint = if round + 2 >= max_rounds {
                    "This is your final synthesis round. Reply cleanly for the user without emitting another tool_call."
                } else {
                    "You may call one more `cowok_*` tool if needed, or synthesize your final natural-language answer with an HTML5 ```html ... ``` prototype."
                };
                active_prompt.push_str(&format!(
                    "\n\n[TOOL_OBSERVATION round={}]\n{}\n\n{}",
                    round + 1,
                    tool_out.chars().take(4000).collect::<String>(),
                    next_hint
                ));
                continue;
            }
        }

        let verify_step_num = (react_trace.len() as u8).saturating_add(1);
        let (preview_opt, verify_step) = extract_and_verify_preview_html(&raw_text_owned, verify_step_num);
        if preview_opt.is_none()
            && is_unclosed_html_fence(&raw_text_owned)
            && enable_react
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
            active_prompt.push_str(
                "\n\n[PREVIEW_TRUNCATED_FEEDBACK]\nYour previous ```html block was truncated before closing `</html>` and closing ```` ``` ````.\nEmit a sleek, compact HTML5 prototype strictly <= 24 KiB (~350-500 lines using concise single-line CSS classes) so the complete document finishes cleanly with `</html>` and closing ```` ``` ````.",
            );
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
                && round + 1 < max_rounds
                && total_budget_ms.saturating_sub(loop_start.elapsed().as_millis() as u64) > 25_000
            {
                active_prompt.push_str(&format!(
                    "\n\n[PREVIEW_SANITIZER_FEEDBACK]\nYour HTML prototype failed Live Preview sanitization: {}.\nRemove forbidden constructs/tags (no `<script>`, no `on*`, keep valid semantic SVG/CSS) and emit your fixed complete response now.",
                    vs.summary
                ));
                continue;
            }
        }
        verified_preview_html = preview_opt;
        break;
    }

    let safe_reply_raw = sanitize_raw_tool_call_only_reply(&raw_text_owned, &react_trace);
    let norm = PostExecutionNormalizer::normalize(&safe_reply_raw);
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
            duration_ms: loop_start.elapsed().as_millis() as u64,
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
    let (inferred_prefix, cleaned_model_id): (Option<String>, Option<String>) =
        match req.model_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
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
                        if pfx_low == "ollama" {
                            (Some(pfx_low), Some(rest_trim.to_string()))
                        } else {
                            (Some(pfx_low), Some(rest_trim.to_string()))
                        }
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

    // Compile 2-breakpoint progressive skill context (Tier-1 index + Tier-2 JIT SKILL.md + Tier-3 refs + SQLite history)
    // upfront so BOTH BYOS CLI and BYOK HTTP lanes benefit from UnifiedSkillCatalog and emit skillTrace telemetry.
    let state_meta = state.clone();
    let tid_meta = tenant_id.clone();
    let pid_meta = resolved_project_id.clone();
    let sid_meta = safe_session_id.clone();
    let prompt_meta = prompt.to_string();
    let (model_registry, cache_hints, compiled_zone2_dynamic, compiled_byos_prompt, skill_trace) =
        tokio::task::spawn_blocking(move || {
            let models = load_tenant_model_registry(&state_meta, &tid_meta);
            let history = load_session_conversation_history(&state_meta, &tid_meta, &pid_meta, &sid_meta);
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
            (models, hints, zone2_dynamic, byos_full, Some(trace))
        })
        .await
        .unwrap_or_else(|_| {
            (
                Vec::new(),
                PromptCacheHints::default(),
                prompt.to_string(),
                prompt.to_string(),
                None,
            )
        });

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
            timeout_ms.max(180_000).min(MAX_TIMEOUT_MS)
        } else {
            timeout_ms
        };
        return execute_byos_adapter(
            &state,
            &tenant_id,
            &resolved_project_id,
            execution_id,
            safe_session_id,
            chosen_adapter,
            cleaned_model_id,
            req.reasoning_effort,
            byos_payload,
            effective_byos_timeout,
            skill_trace,
            request_id,
        )
        .await;
    }

    // Load tenant-scoped BYOK credentials from encrypted VaultStore + RAM-only VaultStore
    let state_clone = state.clone();
    let tid_clone = tenant_id.clone();
    let (creds, _) =
        tokio::task::spawn_blocking(move || load_tenant_byok_credentials(&state_clone, &tid_clone))
            .await
            .unwrap_or_else(|_| (Vec::new(), Vec::new()));

    // If caller explicitly selected a BYOS CLI-prefixed model (e.g. `codex:gpt-5.6-luna`) and no BYOK
    // credential exists for that provider in `auto` mode, dispatch directly to the matching BYOS CLI adapter.
    if mode == "auto" {
        if let Some(ref pfx) = inferred_prefix {
            let has_matching_byok = creds.iter().any(|c| {
                canonical_provider_id(&c.provider_id) == canonical_provider_id(pfx)
            });
            let is_cli_only_prefix = matches!(
                pfx.as_str(),
                "codex" | "opencode" | "qwen" | "pi" | "copilot" | "cursor" | "agy"
            ) || (!has_matching_byok && matches!(pfx.as_str(), "claude" | "gemini"));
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
                        timeout_ms.max(180_000).min(MAX_TIMEOUT_MS)
                    } else {
                        timeout_ms
                    };
                    return execute_byos_adapter(
                        &state,
                        &tenant_id,
                        &resolved_project_id,
                        execution_id,
                        safe_session_id,
                        chosen_adapter,
                        cleaned_model_id,
                        req.reasoning_effort,
                        byos_payload,
                        effective_byos_timeout,
                        skill_trace,
                        request_id,
                    )
                    .await;
                }
            }
        }
    }

    // In mode == "auto", if no BYOK creds exist, automatically fall back to first ready BYOS CLI adapter (M-04)
    if creds.is_empty() {
        if mode == "auto" {
            let ready_adapter = tokio::task::spawn_blocking(|| {
                CliAdapterRegistry::probe_all()
                    .into_iter()
                    .find(|a| a.sandbox_ready)
                    .map(|a| a.id)
            })
            .await
            .ok()
            .flatten();
            if let Some(chosen_adapter) = ready_adapter {
                let byos_payload = if chosen_adapter == "echo-test" {
                    prompt.to_string()
                } else {
                    compiled_byos_prompt
                };
                return execute_byos_adapter(
                    &state,
                    &tenant_id,
                    &resolved_project_id,
                    execution_id,
                    safe_session_id,
                    chosen_adapter,
                    cleaned_model_id,
                    req.reasoning_effort,
                    byos_payload,
                    timeout_ms,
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

    let router = ByokGatewayRouter::new(gateway_cooldowns()).with_model_registry(model_registry);
    let mut react_trace: Vec<ReactTraceStep> = Vec::new();
    let mut collected_ui_events: Vec<serde_json::Value> = Vec::new();
    let mut active_zone2 = compiled_zone2_dynamic;

    // Step 1 (Real Project Observation): preload live hidden specs + DAG screens for project-scoped turns
    if resolved_project_id != "standalone" {
        let st_obs = state.clone();
        let tid_obs = tenant_id.clone();
        let pid_obs = resolved_project_id.clone();
        if let Ok((obs_block, obs_step)) = tokio::task::spawn_blocking(move || {
            observe_project_state_and_specs(&st_obs, &tid_obs, &pid_obs)
        })
        .await
        {
            react_trace.push(obs_step);
            if !obs_block.is_empty() {
                active_zone2.push_str(&obs_block);
            }
        }
        active_zone2.push_str(build_autonomous_react_contract());
    }

    let loop_start = std::time::Instant::now();
    let mut total_duration_ms = 0u64;
    let mut final_res: Option<bot_fleet::ByokExecutionResult> = None;
    let mut verified_preview_html: Option<String> = None;
    let mut last_err: Option<BotFleetError> = None;

    for round in 0..MAX_REACT_ROUNDS {
        let remaining_ms = timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64);
        if round > 0 && remaining_ms < 8_000 {
            break;
        }
        let turn_timeout = if round == 0 { timeout_ms } else { remaining_ms };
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
                if round + 1 < MAX_REACT_ROUNDS {
                    if let Some((tool_name, tool_args)) = extract_react_tool_call(&res.raw_content) {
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
                        let tname_clone = tool_name.clone();
                        let t0_tool = std::time::Instant::now();
                        let (tool_out, mut new_evts) = tokio::task::spawn_blocking(move || {
                            execute_react_tool(&st_tool, &tid_tool, &pid_tool, &tname_clone, &tool_args)
                        })
                        .await
                        .unwrap_or_else(|_| ("{\"error\":\"tool_worker_failed\"}".to_string(), Vec::new()));
                        collected_ui_events.append(&mut new_evts);
                        react_trace.push(ReactTraceStep {
                            step: step_idx.saturating_add(1),
                            phase: "observation".to_string(),
                            tool_name: Some(tool_name),
                            summary: tool_out.chars().take(240).collect(),
                            duration_ms: t0_tool.elapsed().as_millis() as u64,
                        });
                        let next_hint = if round + 2 >= MAX_REACT_ROUNDS {
                            "This is your final synthesis round. Now synthesize your final response cleanly without emitting another tool_call."
                        } else {
                            "You may call one more tool if needed, or synthesize your final natural-language answer with an HTML5 ```html ... ``` prototype."
                        };
                        active_zone2.push_str(&format!(
                            "\n\n[TOOL_OBSERVATION round={}]\n{}\n\n{}",
                            round + 1,
                            tool_out.chars().take(4000).collect::<String>(),
                            next_hint
                        ));
                        final_res = Some(res);
                        continue;
                    }
                }
                final_res = Some(res.clone());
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
                        && timeout_ms.saturating_sub(loop_start.elapsed().as_millis() as u64) > 20_000
                    {
                        active_zone2.push_str(&format!(
                            "\n\n[PREVIEW_SANITIZER_FEEDBACK]\nYour HTML prototype failed Live Preview sanitization: {}.\nFix the disallowed construct (no `<script>`, no `on*`, valid semantic SVG/CSS) and emit your complete fixed response now.",
                            vs.summary
                        ));
                        continue;
                    }
                }
                verified_preview_html = preview_opt;
                break;
            }
            Err(e) => {
                last_err = Some(e);
                break;
            }
        }
    }

    match final_res {
        Some(res) => {
            let norm = PostExecutionNormalizer::normalize(&res.raw_content);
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
                    duration_ms: total_duration_ms.max(res.duration_ms),
                    executed_at: Utc::now().timestamp_millis(),
                    skill_trace,
                    react_trace,
                    ui_events: collected_ui_events,
                    preview_html: verified_preview_html,
                },
                request_id,
            )
        }
        None => match last_err.unwrap_or_else(|| {
            BotFleetError::NoConfiguredProvider("BYOK execution returned no result".into())
        }) {
        BotFleetError::RateLimitedOrUnavailable {
            message,
            cooldown_applied,
            failover_providers,
            retry_after_secs,
        } => {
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
        },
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
}
