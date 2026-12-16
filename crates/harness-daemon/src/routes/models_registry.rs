// @story 08.7
// @implements AC-03 (Daemon HTTP route for GET /api/v1/models/registry backed by V24 model_registry_profiles)
use axum::{
    extract::{Extension, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use bot_fleet::{
    builtin_seed_models, canonical_provider_id, enrich_entry_efforts, list_registry_models,
    CacheStrategy, ModelRegistryEntry, ModelTier,
};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::daemon_auth::{
    is_valid_superadmin_bearer, FlowPrincipal, LegacyAuthKind, VerifiedLegacyIngress,
};
use crate::routes::doctor_usage::DoctorModelOptionDto;
use crate::routes::DaemonAppState;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelsRegistryQuery {
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub include_disabled: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelVisibilityUpdateItem {
    pub provider_id: String,
    pub model_id: String,
    #[serde(default)]
    pub display_name: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateModelsVisibilityRequest {
    pub updates: Vec<ModelVisibilityUpdateItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelsRegistryPayload {
    pub models: Vec<ModelRegistryEntry>,
}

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
    request_id: String,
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
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.into(),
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
                "Legacy bearer authentication is not permitted on models registry endpoints",
                request_id.to_string(),
            ));
        }
        return Ok(legacy.principal);
    }
    Err(json_err(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "Missing verified authentication credentials",
        request_id.to_string(),
    ))
}

const MAX_ID_LEN: usize = 128;
const MAX_PROVIDER_ID_LEN: usize = 32;
const MAX_MODEL_ID_LEN: usize = 128;
const MAX_DISPLAY_NAME_LEN: usize = 128;

fn truncate_bound(s: &str, max_chars: usize) -> String {
    s.trim().chars().take(max_chars).collect()
}

/// Loads enabled dynamic model profiles for `tenant_id` (merged with `local-default`),
/// falling back cleanly to `builtin_seed_models()` if `model_registry_profiles` is absent or empty.
///
/// Tenant override semantics:
/// 1. Loads both `tenant_id` and `'local-default'` rows WITHOUT filtering `enabled = 1` in SQL.
/// 2. Merges in Rust so a tenant row with `enabled = 0` properly disables an inherited seed model.
/// 3. Whenever a tenant defines an enabled row with `is_default = 1` for a provider, demotes
///    `'local-default'` seed defaults for that provider so the tenant override ALWAYS wins.
/// 4. Enforces Zod-aligned length bounds (`id/modelId/displayName <= 128`, `providerId <= 32`).
pub fn load_model_registry_from_conn(
    conn: &Connection,
    tenant_id: &str,
) -> Vec<ModelRegistryEntry> {
    load_model_registry_from_conn_filtered(conn, tenant_id, false)
}

pub fn load_model_registry_from_conn_filtered(
    conn: &Connection,
    tenant_id: &str,
    include_disabled: bool,
) -> Vec<ModelRegistryEntry> {
    let sql = "SELECT id, tenant_id, provider_id, model_id, display_name, tier, context_window, \
                      supports_prompt_cache, cache_strategy, is_default, enabled \
               FROM model_registry_profiles \
               WHERE tenant_id IN (?1, 'local-default') \
               ORDER BY CASE WHEN tenant_id = ?1 THEN 0 ELSE 1 END, provider_id ASC, is_default DESC, model_id ASC";
    let Ok(mut stmt) = conn.prepare(sql) else {
        return builtin_seed_models();
    };
    let Ok(rows) = stmt.query_map(params![tenant_id], |r| {
        let row_tenant: String = r.get(1)?;
        let raw_id: String = r.get(0)?;
        let raw_provider: String = r.get(2)?;
        let raw_model: String = r.get(3)?;
        let raw_display: String = r.get(4)?;
        let tier_str: String = r.get(5)?;
        let ctx_win: i64 = r.get(6)?;
        let supports_cache: i64 = r.get(7)?;
        let strat_str: String = r.get(8)?;
        let is_default: i64 = r.get(9)?;
        let enabled: i64 = r.get(10)?;
        Ok((
            row_tenant,
            enrich_entry_efforts(ModelRegistryEntry {
                id: truncate_bound(&raw_id, MAX_ID_LEN),
                provider_id: truncate_bound(&raw_provider, MAX_PROVIDER_ID_LEN),
                model_id: truncate_bound(&raw_model, MAX_MODEL_ID_LEN),
                display_name: truncate_bound(&raw_display, MAX_DISPLAY_NAME_LEN),
                tier: ModelTier::from_db_str(&tier_str),
                context_window: ctx_win.clamp(4096, 2_000_000) as usize,
                supports_prompt_cache: supports_cache != 0,
                cache_strategy: CacheStrategy::from_db_str(&strat_str),
                is_default_for_provider: is_default != 0,
                enabled: enabled != 0,
                supports_thinking: false,
                supported_efforts: Vec::new(),
                default_effort: None,
            }),
        ))
    }) else {
        return builtin_seed_models();
    };

    let caller_tenant = tenant_id.trim();
    let mut raw_count = 0usize;
    let mut seen = std::collections::HashSet::new();
    let mut merged: Vec<(bool, ModelRegistryEntry)> = Vec::new();
    let mut tenant_default_providers = std::collections::HashSet::new();

    for (row_tenant, entry) in rows.flatten() {
        raw_count += 1;
        if entry.id.is_empty() || entry.provider_id.is_empty() || entry.model_id.is_empty() {
            continue;
        }
        let canon_provider = canonical_provider_id(&entry.provider_id);
        let key = (canon_provider.clone(), entry.model_id.clone());
        if seen.insert(key) {
            let is_tenant_row =
                row_tenant.trim() == caller_tenant && caller_tenant != "local-default";
            if is_tenant_row && entry.enabled && entry.is_default_for_provider {
                tenant_default_providers.insert(canon_provider);
            }
            merged.push((is_tenant_row, entry));
        }
    }

    if raw_count == 0 {
        return builtin_seed_models();
    }

    let mut active = Vec::with_capacity(merged.len());
    for (is_tenant_row, mut entry) in merged {
        if !include_disabled && !entry.enabled {
            continue;
        }
        let canon_provider = canonical_provider_id(&entry.provider_id);
        if !is_tenant_row && tenant_default_providers.contains(&canon_provider) {
            entry.is_default_for_provider = false;
        }
        active.push(entry);
    }
    active
}

pub fn load_tenant_model_registry(
    state: &DaemonAppState,
    tenant_id: &str,
) -> Vec<ModelRegistryEntry> {
    match state.registry.pool().connection() {
        Ok(conn) => load_model_registry_from_conn(&conn, tenant_id),
        Err(_) => builtin_seed_models(),
    }
}

pub fn load_tenant_model_registry_all(
    state: &DaemonAppState,
    tenant_id: &str,
) -> Vec<ModelRegistryEntry> {
    match state.registry.pool().connection() {
        Ok(conn) => load_model_registry_from_conn_filtered(&conn, tenant_id, true),
        Err(_) => builtin_seed_models(),
    }
}

/// Persists live upstream-discovered models for `(tenant_id, provider_id)` into SQLite `model_registry_profiles`.
pub fn upsert_discovered_models_for_tenant(
    state: &DaemonAppState,
    tenant_id: &str,
    provider_id: &str,
    discovered: &[DoctorModelOptionDto],
) {
    if discovered.is_empty() {
        return;
    }
    let canon_provider = canonical_provider_id(provider_id);
    let Ok(mut conn) = state.registry.pool().connection() else {
        return;
    };
    let now_ms = Utc::now().timestamp_millis();
    let (supports_cache, cache_strategy) = match canon_provider.as_str() {
        "claude" => (1i64, CacheStrategy::AnthropicEphemeral.as_db_str()),
        "gemini" => (1i64, CacheStrategy::GeminiCachedContent.as_db_str()),
        "openai" | "openrouter" => (1i64, CacheStrategy::OpenaiCacheKey.as_db_str()),
        _ => (0i64, CacheStrategy::None.as_db_str()),
    };

    let Ok(tx) = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate) else {
        return;
    };
    let _ = tx.execute(
        "UPDATE model_registry_profiles SET is_default = 0 WHERE tenant_id = ?1 AND provider_id = ?2",
        params![tenant_id, canon_provider],
    );
    for (idx, item) in discovered.iter().take(128).enumerate() {
        let stripped_model = item
            .id
            .split_once(':')
            .map(|(_, rest)| rest)
            .unwrap_or(&item.id)
            .trim();
        if stripped_model.is_empty() {
            continue;
        }
        let safe_model = truncate_bound(stripped_model, MAX_MODEL_ID_LEN);
        let safe_display = truncate_bound(&item.label, MAX_DISPLAY_NAME_LEN);
        let ctx_win = item
            .context_window
            .unwrap_or(128_000)
            .clamp(4096, 2_000_000) as i64;
        let lower = safe_model.to_ascii_lowercase();
        let tier = if canon_provider == "byos" {
            ModelTier::Tier3Local.as_db_str()
        } else if lower.contains("flash")
            || lower.contains("mini")
            || lower.contains("lite")
            || lower.contains("haiku")
        {
            ModelTier::Tier2Fast.as_db_str()
        } else {
            ModelTier::Tier1Frontier.as_db_str()
        };
        let is_default: i64 = if item.recommended || idx == 0 { 1 } else { 0 };
        let row_id = truncate_bound(
            &format!("live-{tenant_id}-{canon_provider}-{safe_model}"),
            MAX_ID_LEN,
        );
        let _ = tx.execute(
            "INSERT INTO model_registry_profiles (
                id, tenant_id, provider_id, model_id, display_name, tier, context_window,
                supports_prompt_cache, cache_strategy, is_default, enabled, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11)
             ON CONFLICT(tenant_id, provider_id, model_id) DO UPDATE SET
                display_name = excluded.display_name,
                tier = excluded.tier,
                context_window = excluded.context_window,
                is_default = excluded.is_default,
                updated_at = excluded.updated_at",
            params![
                row_id,
                tenant_id,
                canon_provider,
                safe_model,
                safe_display,
                tier,
                ctx_win,
                supports_cache,
                cache_strategy,
                is_default,
                now_ms
            ],
        );
    }
    let _ = tx.commit();
}

/// `GET /api/v1/models/registry`
pub async fn handle_get_models_registry(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    Query(query): Query<ModelsRegistryQuery>,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let tenant_id = principal.tenant_id.clone();
    let provider_filter = query
        .provider_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let include_disabled = query.include_disabled.unwrap_or(false);

    let res = tokio::task::spawn_blocking(move || {
        if include_disabled {
            let mut entries = load_tenant_model_registry_all(&state, &tenant_id);
            if let Some(ref pf) = provider_filter {
                let target = canonical_provider_id(pf);
                entries.retain(|e| canonical_provider_id(&e.provider_id) == target);
            }
            entries.sort_by(|a, b| {
                a.provider_id
                    .cmp(&b.provider_id)
                    .then_with(|| b.is_default_for_provider.cmp(&a.is_default_for_provider))
                    .then_with(|| a.model_id.cmp(&b.model_id))
            });
            entries
        } else {
            let entries = load_tenant_model_registry(&state, &tenant_id);
            list_registry_models(&entries, provider_filter.as_deref())
        }
    })
    .await;

    match res {
        Ok(models) => json_ok(ModelsRegistryPayload { models }, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Model registry lookup worker failed unexpectedly",
            request_id,
        ),
    }
}

/// `PUT /api/v1/models/registry` — Batch-updates per-model chat visibility (`enabled = 0 | 1`)
/// in SQLite `model_registry_profiles` for the authenticated tenant.
pub async fn handle_put_models_visibility(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<UpdateModelsVisibilityRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    if !matches!(principal.role.as_str(), "editor" | "admin" | "superadmin") {
        return json_err(
            StatusCode::FORBIDDEN,
            "AUTH_FORBIDDEN",
            "Editor or admin role required to update model visibility",
            request_id,
        );
    }
    if req.updates.len() > 256 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "At most 256 model visibility updates per request",
            request_id,
        );
    }

    let tenant_id = principal.tenant_id.clone();
    let updates = req.updates;
    let res = tokio::task::spawn_blocking(move || -> Result<Vec<ModelRegistryEntry>, String> {
        let mut conn = state
            .registry
            .pool()
            .connection()
            .map_err(|e| e.to_string())?;
        let now_ms = Utc::now().timestamp_millis();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        for item in updates {
            let raw_provider = item.provider_id.trim();
            let raw_model = item.model_id.trim();
            if raw_provider.is_empty() || raw_model.is_empty() {
                continue;
            }
            let (prov_key, stripped_model) = if let Some((pfx, rest)) = raw_model.split_once(':') {
                let pfx_low = pfx.trim().to_ascii_lowercase();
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
                ) && !rest.trim().is_empty()
                {
                    (pfx_low, rest.trim())
                } else {
                    (raw_provider.to_ascii_lowercase(), raw_model)
                }
            } else {
                (raw_provider.to_ascii_lowercase(), raw_model)
            };
            let canonical = bot_fleet::canonical_provider_id(
                prov_key.strip_prefix("byok-").unwrap_or(&prov_key),
            );
            let safe_provider = truncate_bound(&canonical, MAX_PROVIDER_ID_LEN);
            let safe_model = truncate_bound(stripped_model, MAX_MODEL_ID_LEN);
            let trimmed_display = item
                .display_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&safe_model);
            let safe_display = truncate_bound(trimmed_display, MAX_DISPLAY_NAME_LEN);
            let enabled_i64: i64 = if item.enabled { 1 } else { 0 };
            let row_id = format!("vis-{}", Uuid::new_v4());
            tx.execute(
                "INSERT INTO model_registry_profiles (
                    id, tenant_id, provider_id, model_id, display_name, tier, context_window,
                    supports_prompt_cache, cache_strategy, is_default, enabled, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, 'tier1_frontier', 128000, 0, 'none', 0, ?6, ?7)
                 ON CONFLICT(tenant_id, provider_id, model_id) DO UPDATE SET
                    enabled = excluded.enabled,
                    updated_at = excluded.updated_at",
                params![
                    row_id,
                    tenant_id,
                    safe_provider,
                    safe_model,
                    safe_display,
                    enabled_i64,
                    now_ms
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(load_model_registry_from_conn_filtered(
            &conn, &tenant_id, true,
        ))
    })
    .await;

    match res {
        Ok(Ok(models)) => json_ok(ModelsRegistryPayload { models }, request_id),
        Ok(Err(msg)) => json_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            msg,
            request_id,
        ),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Model visibility update worker failed unexpectedly",
            request_id,
        ),
    }
}

pub fn router() -> Router<DaemonAppState> {
    Router::new().route(
        "/api/v1/models/registry",
        get(handle_get_models_registry).put(handle_put_models_visibility),
    )
}

pub fn build_models_registry_router() -> Router<DaemonAppState> {
    router()
}
