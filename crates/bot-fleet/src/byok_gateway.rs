// @story 11.1
// @implements AC-02, AC-03 (Unified BYOK Gateway, DNS-Pinned SSRF Hardening, Tenant-Scoped 429 Cooldown & Bounded Stream)
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::adapters::validate_model_id;
use crate::model_registry::{
    builtin_seed_models, resolve_cache_strategy, resolve_model_for_provider, CacheStrategy,
    ModelRegistryEntry,
};
use crate::posix_sandbox::redact_secrets_from_text;
use crate::BotFleetError;

pub const CANONICAL_BYOK_PROVIDERS: &[&str] = &[
    "gemini",
    "claude",
    "openai",
    "openrouter",
    "deepseek",
    "typesafe",
    "byos",
];

/// Hard invariant (`Story 16.2`): same-provider account switching is strictly manual-only (`0%` auto-rotation on 429).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AccountSwitchPolicy {
    #[default]
    ManualOnly,
}

impl AccountSwitchPolicy {
    pub fn as_db_str(self) -> &'static str {
        "manual_only"
    }
}

/// Prohibited local infrastructure ports (`EC-SYNC-022` — FalkorDB, Redis, Distro, Ollama/Postgres infra).
pub const PROHIBITED_LOCAL_PORTS: &[u16] = &[
    3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 6390, 7000, 11434, 54321, 54322, 54323,
    54324,
];

const MAX_UPSTREAM_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const DNS_LOOKUP_TIMEOUT_SECS: u64 = 2;

pub fn canonical_provider_id(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = trimmed
        .split_once("::")
        .map(|(head, _)| head.trim())
        .unwrap_or(trimmed);
    match base.to_ascii_lowercase().as_str() {
        "anthropic" | "claude" => "claude".to_string(),
        "google" | "gemini" | "gemini_decision_1" | "gemini-decision-1" | "google_ai_studio" => {
            "gemini".to_string()
        }
        "typesafe" | "typesafe_jev" | "typesafe-jev" => "typesafe".to_string(),
        "openai" => "openai".to_string(),
        "openrouter" => "openrouter".to_string(),
        "deepseek" => "deepseek".to_string(),
        "byos" | "ollama" => "byos".to_string(),
        other => other.to_string(),
    }
}

/// Resolves the dynamic default model ID for `provider_id` using `model_registry` entries
/// (or built-in JSON seed defaults when `entries` is empty).
pub fn resolve_default_model_id(entries: &[ModelRegistryEntry], provider_id: &str) -> String {
    resolve_model_for_provider(entries, provider_id)
        .map(|entry| entry.model_id)
        .unwrap_or_else(|| "gpt-4.1".to_string())
}

/// Normalizes a caller- or DB-supplied `raw_model` into a valid upstream provider model ID:
/// - Strips `<provider>:` prefix (e.g. `gemini:gemini-2.5-flash` -> `gemini-2.5-flash`)
/// - Strips Google `models/` resource prefix
/// - Rejects non-model placeholders/legacy aliases (`cowok-swarm`, `gemini`, `gemini-25`, `claude-37`, etc.)
/// - Rejects cross-provider model mismatches during failover (e.g. `gpt-5.4` against `gemini`)
pub fn normalize_upstream_model_id(
    provider: &str,
    raw_model: Option<&str>,
    registry: &[ModelRegistryEntry],
) -> String {
    let canon_provider = canonical_provider_id(provider);
    let Some(raw) = raw_model.map(str::trim).filter(|s| !s.is_empty()) else {
        return resolve_default_model_id(registry, &canon_provider);
    };

    // Strip leading "<prefix>:" except for BYOS/Ollama tags like "qwen2.5-coder:7b"
    let stripped = if canon_provider != "byos" {
        if let Some((pfx, rest)) = raw.split_once(':') {
            let pfx_norm = pfx.trim().to_ascii_lowercase();
            let rest_trimmed = rest.trim();
            if matches!(
                pfx_norm.as_str(),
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
            ) && !rest_trimmed.is_empty()
            {
                rest_trimmed
            } else {
                raw
            }
        } else {
            raw
        }
    } else {
        raw.strip_prefix("ollama:")
            .or_else(|| raw.strip_prefix("byos:"))
            .unwrap_or(raw)
            .trim()
    };

    let stripped = stripped.strip_prefix("models/").unwrap_or(stripped).trim();

    let lower = stripped.to_ascii_lowercase();
    let is_placeholder_alias = matches!(
        lower.as_str(),
        "" | "auto"
            | "default"
            | "cowok-swarm"
            | "gemini"
            | "google"
            | "gemini-25"
            | "claude"
            | "anthropic"
            | "claude-37"
            | "openai"
            | "codex"
            | "openai-gpt4o"
            | "deepseek"
            | "deepseek-r1"
            | "openrouter"
            | "byos"
            | "byos-custom"
            | "ollama"
            | "agy"
    );
    if is_placeholder_alias {
        return resolve_default_model_id(registry, &canon_provider);
    }

    // Antigravity IDE BYOS-only Gemini aliases are not valid public REST `/v1beta/models/*` IDs
    // unless explicitly synced into the tenant's enabled Gemini model registry.
    let is_byos_only_gemini_alias = canon_provider == "gemini"
        && matches!(
            lower.as_str(),
            "gemini-4-neon"
                | "gemini-4-neon-high"
                | "gemini-4-neon-xhigh"
                | "gemini-4-neon-medium"
                | "gemini-4-neon-low"
                | "gemini-4-carbon"
                | "gemini-4-carbon-high"
                | "gemini-pro-orchestrator-neon"
        )
        && !registry.iter().any(|e| {
            e.enabled
                && canonical_provider_id(&e.provider_id) == "gemini"
                && e.model_id.eq_ignore_ascii_case(stripped)
        });
    if is_byos_only_gemini_alias {
        return resolve_default_model_id(registry, "gemini");
    }

    let cross_provider_mismatch = match canon_provider.as_str() {
        "gemini" => {
            lower.starts_with("gpt-")
                || lower.starts_with("claude-")
                || lower.starts_with("deepseek-")
                || lower.starts_with("o1")
                || lower.starts_with("o3")
                || lower.starts_with("o4")
                || lower.contains('/')
        }
        "claude" => {
            lower.starts_with("gemini-")
                || lower.starts_with("gpt-")
                || lower.starts_with("deepseek-")
                || lower.starts_with("gemma-")
        }
        "openai" => {
            lower.starts_with("gemini-")
                || lower.starts_with("claude-")
                || lower.starts_with("deepseek-")
                || lower.starts_with("gemma-")
        }
        "deepseek" => {
            lower.starts_with("gemini-")
                || lower.starts_with("claude-")
                || lower.starts_with("gpt-")
        }
        _ => false,
    };
    if cross_provider_mismatch {
        return resolve_default_model_id(registry, &canon_provider);
    }

    stripped.to_string()
}

/// Backward-compatible static helper delegating directly to `builtin_seed_models()`
/// (zero duplicate hardcoded provider match table).
pub fn default_model_for_provider(provider_id: &str) -> &'static str {
    static SEED_MODELS: OnceLock<Vec<ModelRegistryEntry>> = OnceLock::new();
    let seeds = SEED_MODELS.get_or_init(builtin_seed_models);
    let canon = canonical_provider_id(provider_id);
    seeds
        .iter()
        .find(|e| {
            e.enabled && e.is_default_for_provider && canonical_provider_id(&e.provider_id) == canon
        })
        .or_else(|| {
            seeds
                .iter()
                .find(|e| e.enabled && canonical_provider_id(&e.provider_id) == canon)
        })
        .map(|e| e.model_id.as_str())
        .unwrap_or("gpt-4.1")
}

/// Default TTL (`1 hour`) for Gemini explicit `cachedContents` handles.
pub const DEFAULT_GEMINI_CACHE_TTL_SECS: u64 = 3600;
const MAX_GEMINI_CACHE_HANDLES: usize = 64;

/// Request specification for creating a Gemini explicit `cachedContents` resource (`POST /v1beta/cachedContents`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiCachedContentCreateRequest {
    pub model: String,
    pub display_name: String,
    pub system_instruction: String,
    pub ttl_secs: u64,
}

/// Builds the wire-compliant Gemini `cachedContents.create` JSON payload with bounded TTL (`60s..=86400s`).
pub fn build_gemini_cached_content_create_payload(req: &GeminiCachedContentCreateRequest) -> Value {
    let model_path = if req.model.trim().starts_with("models/") {
        req.model.trim().to_string()
    } else {
        format!("models/{}", req.model.trim())
    };
    let ttl_secs = req.ttl_secs.clamp(60, 86_400);
    json!({
        "model": model_path,
        "displayName": req.display_name.trim(),
        "systemInstruction": {
            "parts": [{ "text": req.system_instruction }]
        },
        "ttl": format!("{ttl_secs}s")
    })
}

/// Resolves the Gemini `cachedContents` creation endpoint for a given BYOK credential.
pub fn resolve_gemini_cached_contents_endpoint(cred: &ByokCredential) -> String {
    if let Some(ref custom) = cred.endpoint_url {
        let trimmed = custom.trim().trim_end_matches('/');
        if !trimmed.is_empty() {
            if let Some((base, _)) = trimmed.split_once("/models/") {
                return format!("{base}/cachedContents");
            }
            if trimmed.ends_with("/cachedContents") {
                return trimmed.to_string();
            }
            return format!("{trimmed}/cachedContents");
        }
    }
    "https://generativelanguage.googleapis.com/v1beta/cachedContents".to_string()
}

#[derive(Debug, Clone)]
pub struct GeminiCachedContentHandle {
    pub name: String,
    pub catalog_sha256: String,
    pub expires_at: Instant,
}

type GeminiCacheLookupKey = (String, String, String, String);

#[derive(Debug, Default)]
struct GeminiCacheRegistryInner {
    order: VecDeque<GeminiCacheLookupKey>,
    entries: HashMap<GeminiCacheLookupKey, GeminiCachedContentHandle>,
    negative_until: HashMap<GeminiCacheLookupKey, Instant>,
}

/// Bounded in-memory TTL registry for Gemini `cachedContents/*` handles keyed by
/// `(tenant_id, project_id, model_id, catalog_sha256)`.
///
/// Intentionally ephemeral across daemon restarts: Google Gemini `cachedContents/*`
/// resources live on Google's side with bounded TTL (`60s..86400s`), so missing an
/// entry after a process restart safely falls back to creating/refreshing a cache
/// handle without risking stale server-side handle references.
#[derive(Debug, Clone, Default)]
pub struct GeminiCacheHandleRegistry {
    inner: Arc<RwLock<GeminiCacheRegistryInner>>,
}

impl GeminiCacheHandleRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_live(
        &self,
        tenant_id: &str,
        project_id: &str,
        model_id: &str,
        catalog_sha256: &str,
    ) -> Option<String> {
        let key = (
            tenant_id.trim().to_string(),
            project_id.trim().to_string(),
            model_id.trim().to_string(),
            catalog_sha256.trim().to_string(),
        );
        let now = Instant::now();
        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        guard
            .entries
            .get(&key)
            .filter(|h| h.expires_at > now)
            .map(|h| h.name.clone())
    }

    pub fn insert(
        &self,
        tenant_id: &str,
        project_id: &str,
        model_id: &str,
        catalog_sha256: &str,
        name: String,
        ttl_secs: u64,
    ) {
        let key = (
            tenant_id.trim().to_string(),
            project_id.trim().to_string(),
            model_id.trim().to_string(),
            catalog_sha256.trim().to_string(),
        );
        let handle = GeminiCachedContentHandle {
            name,
            catalog_sha256: catalog_sha256.trim().to_string(),
            expires_at: Instant::now() + Duration::from_secs(ttl_secs.clamp(60, 86_400)),
        };
        let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
        if !guard.entries.contains_key(&key) {
            while guard.order.len() >= MAX_GEMINI_CACHE_HANDLES {
                if let Some(evicted) = guard.order.pop_front() {
                    guard.entries.remove(&evicted);
                }
            }
            guard.order.push_back(key.clone());
        }
        guard.entries.insert(key, handle);
    }

    pub fn is_negatively_cached(
        &self,
        tenant_id: &str,
        project_id: &str,
        model_id: &str,
        prefix_sha256: &str,
    ) -> bool {
        let key = (
            tenant_id.trim().to_string(),
            project_id.trim().to_string(),
            model_id.trim().to_string(),
            prefix_sha256.trim().to_string(),
        );
        let now = Instant::now();
        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        guard
            .negative_until
            .get(&key)
            .is_some_and(|until| *until > now)
    }

    pub fn record_negative(
        &self,
        tenant_id: &str,
        project_id: &str,
        model_id: &str,
        prefix_sha256: &str,
        cooldown_secs: u64,
    ) {
        let key = (
            tenant_id.trim().to_string(),
            project_id.trim().to_string(),
            model_id.trim().to_string(),
            prefix_sha256.trim().to_string(),
        );
        let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
        guard.entries.remove(&key);
        guard.negative_until.insert(
            key,
            Instant::now() + Duration::from_secs(cooldown_secs.clamp(30, 3_600)),
        );
    }

    pub fn invalidate_key(
        &self,
        tenant_id: &str,
        project_id: &str,
        model_id: &str,
        prefix_sha256: &str,
    ) {
        let key = (
            tenant_id.trim().to_string(),
            project_id.trim().to_string(),
            model_id.trim().to_string(),
            prefix_sha256.trim().to_string(),
        );
        let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
        guard.order.retain(|k| k != &key);
        guard.entries.remove(&key);
    }

    pub fn invalidate_tenant(&self, tenant_id: &str) {
        let target = tenant_id.trim();
        let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
        guard.order.retain(|k| k.0 != target);
        guard.entries.retain(|k, _| k.0 != target);
        guard.negative_until.retain(|k, _| k.0 != target);
    }
}

/// Process-shared Gemini `cachedContents/*` handle registry used by live daemon BYOK routers
/// and invalidated alongside `UnifiedSkillCatalog` reloads.
pub fn shared_gemini_cache_registry() -> GeminiCacheHandleRegistry {
    static REGISTRY: OnceLock<GeminiCacheHandleRegistry> = OnceLock::new();
    REGISTRY.get_or_init(GeminiCacheHandleRegistry::new).clone()
}

/// Wire-native prompt caching metadata passed from the 2-Breakpoint Prompt Compiler (`Story 08.7`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptCacheHints {
    pub project_id: String,
    pub catalog_sha256: String,
    #[serde(default)]
    pub zone1_static_prefix: Option<String>,
    #[serde(default)]
    pub cached_content_name: Option<String>,
    #[serde(default)]
    pub history_breakpoint_block: Option<String>,
}

/// Zero-PII provider cache usage counters extracted from upstream responses.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptCacheTelemetry {
    pub cache_strategy: String,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub fallback_uncached: bool,
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub telemetry_source: String,
}

pub const DEFAULT_ACTIVE_MULTIMODAL_WINDOW_TURNS: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WireToolDefinition {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub input_schema: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WireToolCall {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
    #[serde(default)]
    pub thought_signature: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WireTurnMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub provider_opaque_blocks: Vec<Value>,
    #[serde(default)]
    pub tool_calls: Vec<WireToolCall>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub cas_media_refs: Vec<String>,
    #[serde(default)]
    pub inline_media: Vec<VisionMediaPart>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VisionMediaPart {
    pub mime_type: String,
    pub base64_data: String,
    pub filename: String,
}

#[derive(Debug, Clone, Default)]
pub struct ByokWireContext {
    pub session_id: Option<String>,
    pub zone1_prefix_sha256: Option<String>,
    pub multi_turn_messages: Vec<WireTurnMessage>,
    pub media_parts: Vec<VisionMediaPart>,
    pub tools: Vec<WireToolDefinition>,
    pub active_multimodal_window_turns: Option<usize>,
    pub estimated_zone1_tokens: usize,
    pub prefer_gemini_implicit_default: bool,
    pub enable_extended_ttl: bool,
}

#[derive(Clone)]
pub struct ByokCredential {
    pub provider_id: String,
    pub api_key: Zeroizing<String>,
    pub endpoint_url: Option<String>,
    pub model_id: Option<String>,
}

impl std::fmt::Debug for ByokCredential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ByokCredential")
            .field("provider_id", &self.provider_id)
            .field("api_key", &"[REDACTED]")
            .field("endpoint_url", &self.endpoint_url)
            .field("model_id", &self.model_id)
            .finish()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCooldownDto {
    pub provider_id: String,
    pub configured: bool,
    pub in_cooldown: bool,
    pub retry_after_secs: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cooldown_until_ms: Option<i64>,
    pub consecutive_429s: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
struct CooldownEntry {
    until: Instant,
    until_epoch_ms: i64,
    consecutive_429s: u32,
    last_error: Option<String>,
}

type TenantProviderKey = (String, String);

/// Serializable cooldown snapshot record for hydrating/persisting `CooldownTracker`
/// across daemon restarts without losing active rate-limit backoff latches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedCooldownRecord {
    pub tenant_id: String,
    pub provider_id: String,
    pub until_epoch_ms: i64,
    pub consecutive_429s: u32,
    pub last_error: Option<String>,
}

/// Tenant-scoped HTTP 429 cooldown tracker keyed by `(tenant_id, canonical_provider_id)`.
#[derive(Debug, Clone, Default)]
pub struct CooldownTracker {
    entries: Arc<RwLock<HashMap<TenantProviderKey, CooldownEntry>>>,
}

impl CooldownTracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn key(tenant_id: &str, provider_id: &str) -> TenantProviderKey {
        (
            tenant_id.trim().to_string(),
            canonical_provider_id(provider_id),
        )
    }

    /// Records a 429 rate-limit cooldown latch scoped strictly to `(tenant_id, provider_id)`.
    pub fn record_rate_limit(
        &self,
        tenant_id: &str,
        provider_id: &str,
        retry_after_secs: Option<u64>,
        reason: Option<String>,
    ) -> u64 {
        let key = Self::key(tenant_id, provider_id);
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        let prev_count = guard.get(&key).map(|e| e.consecutive_429s).unwrap_or(0);
        let next_count = prev_count.saturating_add(1);
        let backoff = retry_after_secs
            .filter(|s| *s > 0)
            .unwrap_or_else(|| (1u64 << next_count.min(6)).clamp(2, 60))
            .clamp(1, 300);
        let until = Instant::now() + Duration::from_secs(backoff);
        let until_epoch_ms = Utc::now().timestamp_millis() + (backoff as i64 * 1000);
        guard.insert(
            key,
            CooldownEntry {
                until,
                until_epoch_ms,
                consecutive_429s: next_count,
                last_error: reason,
            },
        );
        backoff
    }

    /// Returns remaining cooldown seconds if `(tenant_id, provider_id)` is currently latched.
    pub fn remaining_cooldown_secs(&self, tenant_id: &str, provider_id: &str) -> Option<u64> {
        let key = Self::key(tenant_id, provider_id);
        let now = Instant::now();
        let guard = self.entries.read().unwrap_or_else(|e| e.into_inner());
        guard.get(&key).and_then(|entry| {
            if entry.until > now {
                Some(entry.until.saturating_duration_since(now).as_secs().max(1))
            } else {
                None
            }
        })
    }

    pub fn min_remaining_cooldown_secs(
        &self,
        tenant_id: &str,
        providers: &[String],
    ) -> Option<u64> {
        providers
            .iter()
            .filter_map(|p| self.remaining_cooldown_secs(tenant_id, p))
            .min()
    }

    pub fn clear(&self, tenant_id: &str, provider_id: &str) {
        let key = Self::key(tenant_id, provider_id);
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        guard.remove(&key);
    }

    pub fn snapshot(
        &self,
        tenant_id: &str,
        configured_providers: &[String],
    ) -> Vec<ProviderCooldownDto> {
        let now = Instant::now();
        let guard = self.entries.read().unwrap_or_else(|e| e.into_inner());
        let configured_canon: Vec<String> = configured_providers
            .iter()
            .map(|p| canonical_provider_id(p))
            .collect();

        CANONICAL_BYOK_PROVIDERS
            .iter()
            .map(|pid| {
                let entry = guard.get(&(tenant_id.trim().to_string(), (*pid).to_string()));
                let remaining = entry
                    .filter(|e| e.until > now)
                    .map(|e| e.until.saturating_duration_since(now).as_secs().max(1))
                    .unwrap_or(0);
                let in_cooldown = remaining > 0;
                ProviderCooldownDto {
                    provider_id: (*pid).to_string(),
                    configured: configured_canon.iter().any(|c| c == pid),
                    in_cooldown,
                    retry_after_secs: remaining,
                    cooldown_until_ms: if in_cooldown {
                        entry.map(|e| e.until_epoch_ms)
                    } else {
                        None
                    },
                    consecutive_429s: entry.map(|e| e.consecutive_429s).unwrap_or(0),
                    last_error: entry.and_then(|e| e.last_error.clone()),
                }
            })
            .collect()
    }

    /// Hydrates a persisted cooldown latch from durable storage without incrementing
    /// `consecutive_429s`. Returns `true` if a live cooldown was applied or extended.
    pub fn hydrate_if_absent_or_later(
        &self,
        tenant_id: &str,
        provider_id: &str,
        until_epoch_ms: i64,
        consecutive_429s: u32,
        last_error: Option<String>,
    ) -> bool {
        let now_ms = Utc::now().timestamp_millis();
        let remaining_ms = until_epoch_ms - now_ms;
        if remaining_ms <= 0 {
            return false;
        }
        let key = Self::key(tenant_id, provider_id);
        let remaining_dur = Duration::from_millis((remaining_ms as u64).clamp(1_000, 300_000));
        let now = Instant::now();
        let until = now + remaining_dur;
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        let should_write = match guard.get(&key) {
            None => true,
            Some(existing) => existing.until <= now || until_epoch_ms > existing.until_epoch_ms,
        };
        if !should_write {
            return false;
        }
        let prev_count = guard.get(&key).map(|e| e.consecutive_429s).unwrap_or(0);
        guard.insert(
            key,
            CooldownEntry {
                until,
                until_epoch_ms,
                consecutive_429s: prev_count.max(consecutive_429s).max(1),
                last_error,
            },
        );
        true
    }

    /// Exports all currently active (unexpired) cooldown records for persistence.
    pub fn export_live_records(&self) -> Vec<PersistedCooldownRecord> {
        let now = Instant::now();
        let now_ms = Utc::now().timestamp_millis();
        let guard = self.entries.read().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .filter(|(_, entry)| entry.until > now && entry.until_epoch_ms > now_ms)
            .map(
                |((tenant_id, provider_id), entry)| PersistedCooldownRecord {
                    tenant_id: tenant_id.clone(),
                    provider_id: provider_id.clone(),
                    until_epoch_ms: entry.until_epoch_ms,
                    consecutive_429s: entry.consecutive_429s,
                    last_error: entry.last_error.clone(),
                },
            )
            .collect()
    }

    /// Restores active cooldown records into this tracker, skipping expired rows.
    pub fn hydrate_from_records(&self, records: &[PersistedCooldownRecord]) -> usize {
        let mut applied = 0usize;
        for rec in records {
            if self.hydrate_if_absent_or_later(
                &rec.tenant_id,
                &rec.provider_id,
                rec.until_epoch_ms,
                rec.consecutive_429s,
                rec.last_error.clone(),
            ) {
                applied += 1;
            }
        }
        applied
    }
}

#[derive(Debug, Clone)]
pub struct ByokExecutionResult {
    pub provider_id: String,
    pub model_id: String,
    pub raw_content: String,
    pub cooldown_applied: bool,
    pub failover_providers: Vec<String>,
    pub duration_ms: u64,
    pub http_status: u16,
    pub cache_telemetry: PromptCacheTelemetry,
    pub native_tool_calls: Vec<WireToolCall>,
    pub provider_opaque_blocks: Vec<Value>,
}

fn normalize_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        IpAddr::V4(_) => ip,
    }
}

fn is_forbidden_ipv4_address(v4: std::net::Ipv4Addr) -> bool {
    let [a, b, c, _] = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_unspecified()
        || v4.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (b & 0b1100_0000) == 64)
        || (a == 192 && b == 0 && c == 2)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
}

fn is_forbidden_non_public_ip(raw_ip: IpAddr) -> bool {
    match normalize_ip(raw_ip) {
        IpAddr::V4(v4) => is_forbidden_ipv4_address(v4),
        IpAddr::V6(v6) => {
            if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
                return true;
            }
            let segments = v6.segments();
            if (segments[0] & 0xfe00) == 0xfc00 || (segments[0] & 0xffc0) == 0xfe80 {
                return true;
            }
            let is_v4_embedded = segments[0] == 0
                && segments[1] == 0
                && segments[2] == 0
                && segments[3] == 0
                && segments[4] == 0
                && (segments[5] == 0xffff || segments[5] == 0);
            let is_nat64_embedded = segments[0] == 0x0064
                && segments[1] == 0xff9b
                && segments[2] == 0
                && segments[3] == 0
                && segments[4] == 0
                && segments[5] == 0;
            let is_nat64_local =
                segments[0] == 0x0064 && segments[1] == 0xff9b && segments[2] == 0x0001;
            let is_6to4 = segments[0] == 0x2002;
            let is_teredo = segments[0] == 0x2001 && segments[1] == 0x0000;
            let is_isatap = (segments[4] & 0xfcff) == 0 && segments[5] == 0x5efe;

            if is_nat64_local || is_teredo {
                return true;
            }

            if is_v4_embedded || is_nat64_embedded || is_6to4 || is_isatap {
                let embedded_v4 = if is_v4_embedded {
                    v6.to_ipv4()
                } else if is_6to4 {
                    Some(std::net::Ipv4Addr::new(
                        (segments[1] >> 8) as u8,
                        (segments[1] & 0xff) as u8,
                        (segments[2] >> 8) as u8,
                        (segments[2] & 0xff) as u8,
                    ))
                } else {
                    Some(std::net::Ipv4Addr::new(
                        (segments[6] >> 8) as u8,
                        (segments[6] & 0xff) as u8,
                        (segments[7] >> 8) as u8,
                        (segments[7] & 0xff) as u8,
                    ))
                };
                if let Some(v4) = embedded_v4 {
                    if is_forbidden_ipv4_address(v4) {
                        return true;
                    }
                }
            }
            false
        }
    }
}

/// Validates and DNS-pins an upstream provider URL against SSRF, IPv4-mapped IPv6 bypasses,
/// prohibited infra ports, non-HTTPS remote hosts, and DNS rebinding.
pub async fn resolve_and_pin_provider_endpoint(
    url_str: &str,
    provider: &str,
    allow_loopback_for_cloud: bool,
) -> Result<(String, SocketAddr), BotFleetError> {
    let parsed = reqwest::Url::parse(url_str)
        .map_err(|e| BotFleetError::InvalidEndpoint(format!("Malformed provider URL: {e}")))?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err(BotFleetError::InvalidEndpoint(
            "Provider endpoint must use https:// or local BYOS http://".into(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| BotFleetError::InvalidEndpoint("Endpoint missing host".into()))?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    let port = parsed
        .port_or_known_default()
        .ok_or_else(|| BotFleetError::InvalidEndpoint("Endpoint missing port".into()))?;

    let addrs = tokio::time::timeout(
        Duration::from_secs(DNS_LOOKUP_TIMEOUT_SECS),
        tokio::net::lookup_host((host.as_str(), port)),
    )
    .await
    .map_err(|_| BotFleetError::InvalidEndpoint("Provider DNS lookup timed out".into()))?
    .map_err(|e| BotFleetError::InvalidEndpoint(format!("Provider DNS lookup failed: {e}")))?;

    let mut pinned: Option<SocketAddr> = None;
    for sa in addrs {
        let norm_ip = normalize_ip(sa.ip());
        if norm_ip.is_loopback() {
            let is_byos = canonical_provider_id(provider) == "byos";
            if !is_byos && !allow_loopback_for_cloud {
                return Err(BotFleetError::InvalidEndpoint(format!(
                    "SSRF blocked loopback endpoint for cloud provider '{provider}'"
                )));
            }
            if port < 1024 || PROHIBITED_LOCAL_PORTS.contains(&port) {
                return Err(BotFleetError::InvalidEndpoint(format!(
                    "SSRF blocked prohibited loopback port {port}"
                )));
            }
        } else {
            if scheme != "https" {
                return Err(BotFleetError::InvalidEndpoint(
                    "Non-loopback provider endpoint MUST use https://".into(),
                ));
            }
            if is_forbidden_non_public_ip(norm_ip) {
                return Err(BotFleetError::InvalidEndpoint(
                    "SSRF blocked private/link-local/CGNAT/reserved IP address".into(),
                ));
            }
        }
        if pinned.is_none() {
            pinned = Some(SocketAddr::new(norm_ip, sa.port()));
        }
    }

    let chosen = pinned.ok_or_else(|| {
        BotFleetError::InvalidEndpoint(format!("DNS returned no addresses for '{host}'"))
    })?;
    Ok((host, chosen))
}

fn resolve_provider_endpoint_url(
    cred: &ByokCredential,
    model: &str,
) -> Result<String, BotFleetError> {
    let provider = canonical_provider_id(&cred.provider_id);
    let allow_slash = provider != "gemini";
    let safe_model = validate_model_id(model, allow_slash)?;

    if let Some(ref custom) = cred.endpoint_url {
        let trimmed = custom.trim().trim_end_matches('/');
        if !trimmed.is_empty() {
            if provider == "claude" && !trimmed.ends_with("/messages") {
                return Ok(format!("{trimmed}/v1/messages"));
            }
            if provider == "gemini" && !trimmed.contains(":generateContent") {
                return Ok(format!("{trimmed}/models/{safe_model}:generateContent"));
            }
            if matches!(
                provider.as_str(),
                "openai" | "openrouter" | "deepseek" | "byos"
            ) && !trimmed.ends_with("/chat/completions")
                && !trimmed.ends_with("/responses")
            {
                return Ok(format!("{trimmed}/chat/completions"));
            }
            return Ok(trimmed.to_string());
        }
    }

    match provider.as_str() {
        "gemini" => Ok(format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{safe_model}:generateContent"
        )),
        "claude" => Ok("https://api.anthropic.com/v1/messages".to_string()),
        "openai" => Ok("https://api.openai.com/v1/chat/completions".to_string()),
        "openrouter" => Ok("https://openrouter.ai/api/v1/chat/completions".to_string()),
        "deepseek" => Ok("https://api.deepseek.com/chat/completions".to_string()),
        "typesafe" => Ok("https://api.typesafe.ai/v1/systemone".to_string()),
        "byos" => Err(BotFleetError::InvalidEndpoint(
            "BYOS provider requires an explicit custom endpointUrl".into(),
        )),
        _ => Err(BotFleetError::InvalidEndpoint(format!(
            "Unsupported BYOK provider '{provider}'"
        ))),
    }
}

fn parse_retry_after_secs(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .filter(|secs| *secs > 0)
}

async fn read_bounded_response_text(mut resp: reqwest::Response) -> Result<String, BotFleetError> {
    let mut buf = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| BotFleetError::GatewayError(format!("Failed reading upstream chunk: {e}")))?
    {
        if buf.len().saturating_add(chunk.len()) > MAX_UPSTREAM_RESPONSE_BYTES {
            return Err(BotFleetError::GatewayError(
                "Upstream response exceeded 4 MiB safety ceiling".into(),
            ));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn extract_text_from_provider_json(provider: &str, body: &Value) -> Option<String> {
    match provider {
        "gemini" => body
            .get("candidates")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(Value::as_array)
            .map(|parts| {
                parts
                    .iter()
                    .filter(|p| !p.get("thought").and_then(Value::as_bool).unwrap_or(false))
                    .filter_map(|p| p.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .filter(|s| !s.is_empty()),
        "claude" => body
            .get("content")
            .and_then(Value::as_array)
            .map(|blocks| {
                blocks
                    .iter()
                    .filter(|b| {
                        let ty = b.get("type").and_then(Value::as_str).unwrap_or("text");
                        ty == "text"
                    })
                    .filter_map(|b| b.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .filter(|s| !s.is_empty()),
        _ => body
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                body.get("output_text")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .or_else(|| {
                body.get("response")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            }),
    }
}

/// Extracts provider-native tool-call objects (`tool_use`, `tool_calls`, `functionCall`) from upstream JSON.
pub fn extract_native_tool_calls_from_provider_json(
    provider: &str,
    body: &Value,
) -> Vec<WireToolCall> {
    let mut out = Vec::new();
    match provider {
        "claude" => {
            if let Some(blocks) = body.get("content").and_then(Value::as_array) {
                for (idx, blk) in blocks.iter().enumerate() {
                    if blk.get("type").and_then(Value::as_str) == Some("tool_use") {
                        let name = blk
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if name.is_empty() {
                            continue;
                        }
                        let id = blk
                            .get("id")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("toolu_{idx}_{name}"));
                        let arguments = blk.get("input").cloned().unwrap_or_else(|| json!({}));
                        out.push(WireToolCall {
                            id,
                            name,
                            arguments,
                            thought_signature: None,
                        });
                    }
                }
            }
        }
        "gemini" => {
            if let Some(parts) = body
                .get("candidates")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(Value::as_array)
            {
                for (idx, part) in parts.iter().enumerate() {
                    if let Some(fc) = part.get("functionCall") {
                        let name = fc
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if name.is_empty() {
                            continue;
                        }
                        let arguments = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                        let thought_sig = part
                            .get("thoughtSignature")
                            .or_else(|| part.get("thought_signature"))
                            .and_then(Value::as_str)
                            .map(str::to_string);
                        let id = fc
                            .get("id")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("gem_fc_{idx}_{name}"));
                        out.push(WireToolCall {
                            id,
                            name,
                            arguments,
                            thought_signature: thought_sig,
                        });
                    }
                }
            }
        }
        _ => {
            if let Some(calls) = body
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("message"))
                .and_then(|m| m.get("tool_calls"))
                .and_then(Value::as_array)
            {
                for (idx, tc) in calls.iter().enumerate() {
                    let func = tc.get("function").unwrap_or(tc);
                    let name = func
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if name.is_empty() {
                        continue;
                    }
                    let id = tc
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            normalize_openai_tool_call_id(&format!("oai_tc_{idx}_{name}"))
                        });
                    let arguments = match func.get("arguments") {
                        Some(Value::String(s)) => {
                            serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({ "raw": s }))
                        }
                        Some(v) => v.clone(),
                        None => json!({}),
                    };
                    out.push(WireToolCall {
                        id,
                        name,
                        arguments,
                        thought_signature: None,
                    });
                }
            }
        }
    }
    out
}

/// Extracts provider-opaque thinking/signature blocks (`thinking`, `redacted_thinking`,
/// Gemini `thoughtSignature`, OpenRouter/OpenAI `reasoning_details`) for lossless A -> B -> A restoration.
pub fn extract_provider_opaque_blocks_from_json(provider: &str, body: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    match provider {
        "claude" => {
            if let Some(blocks) = body.get("content").and_then(Value::as_array) {
                for blk in blocks {
                    let ty = blk.get("type").and_then(Value::as_str).unwrap_or("");
                    if matches!(ty, "thinking" | "redacted_thinking") {
                        out.push(blk.clone());
                    }
                }
            }
        }
        "gemini" => {
            if let Some(parts) = body
                .get("candidates")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(Value::as_array)
            {
                for part in parts {
                    let is_thought = part.get("thought").and_then(Value::as_bool) == Some(true);
                    let has_sig = part.get("thoughtSignature").is_some()
                        || part.get("thought_signature").is_some();
                    if is_thought || has_sig {
                        out.push(part.clone());
                    }
                }
            }
        }
        _ => {
            if let Some(msg) = body
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("message"))
            {
                if let Some(rd) = msg.get("reasoning_details") {
                    out.push(json!({ "type": "reasoning_details", "reasoning_details": rd }));
                }
                if let Some(rc) = msg.get("reasoning_content") {
                    out.push(json!({ "type": "reasoning", "reasoning_content": rc }));
                }
                if let Some(enc) = msg.get("encrypted_content") {
                    out.push(json!({ "type": "reasoning", "encrypted_content": enc }));
                }
            }
        }
    }
    out
}

fn sanitize_cache_key_segment(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(48)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

/// Deterministic OpenAI `prompt_cache_key` derived from `(project_id, catalog_sha256[..16])`.
pub fn format_openai_prompt_cache_key(project_id: &str, catalog_sha256: &str) -> String {
    let proj = sanitize_cache_key_segment(project_id);
    let prefix: String = catalog_sha256
        .trim()
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .take(16)
        .collect();
    let hash_part = if prefix.is_empty() {
        "0000000000000000".to_string()
    } else {
        prefix.to_ascii_lowercase()
    };
    format!("cw:{proj}:{hash_part}")
}

/// Session-scoped OpenAI `prompt_cache_key` preventing cross-session replica contention (`ADR-010`).
pub fn format_openai_prompt_cache_key_scoped(
    project_id: &str,
    session_id: Option<&str>,
    prefix_sha256: &str,
) -> String {
    let proj = sanitize_cache_key_segment(project_id);
    let hash_part: String = prefix_sha256
        .trim()
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .take(16)
        .collect();
    let hash_part = if hash_part.is_empty() {
        "0000000000000000".to_string()
    } else {
        hash_part.to_ascii_lowercase()
    };
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        let sess_seg: String = sanitize_cache_key_segment(sid).chars().take(16).collect();
        format!("cw:{proj}:{sess_seg}:{hash_part}")
    } else {
        format!("cw:{proj}:{hash_part}")
    }
}

/// Builds provider-specific wire-native JSON payloads supporting 2-breakpoint prompt caching:
/// - **Anthropic (`claude`)**: `system` array with `cache_control: { "type": "ephemeral" }` + 2nd breakpoint on tool/history tail.
/// - **Gemini (`gemini`)**: `cachedContent` handle field when present + `systemInstruction` separation.
/// - **OpenAI / OpenRouter**: deterministic `prompt_cache_key` (`cw:<project_id>:<catalog_sha256[..16]>`) + separated `system` prefix message.
pub fn build_provider_wire_payload(
    provider: &str,
    model: &str,
    prompt: &str,
    cache_strategy: CacheStrategy,
    cache_hints: Option<&PromptCacheHints>,
) -> Value {
    build_provider_wire_payload_with_effort(
        provider,
        model,
        prompt,
        cache_strategy,
        cache_hints,
        None,
    )
}

/// Builds provider-specific wire-native JSON payloads with optional reasoning/thinking effort tuning.
pub fn build_provider_wire_payload_with_effort(
    provider: &str,
    model: &str,
    prompt: &str,
    cache_strategy: CacheStrategy,
    cache_hints: Option<&PromptCacheHints>,
    reasoning_effort: Option<&str>,
) -> Value {
    build_provider_wire_payload_with_context(
        provider,
        model,
        prompt,
        cache_strategy,
        cache_hints,
        reasoning_effort,
        None,
    )
}

const BASE62_ALPHABET: &[u8; 62] =
    b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// Deterministically maps any provider tool_call_id into OpenAI's `call_<27-base62>` format (`ADR` Story 18.2).
pub fn normalize_openai_tool_call_id(raw_id: &str) -> String {
    let trimmed = raw_id.trim();
    if trimmed.starts_with("call_")
        && trimmed.len() == 32
        && trimmed[5..].bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return trimmed.to_string();
    }
    let mut hasher = Sha256::new();
    hasher.update(b"cowok-openai-call-id-v1:");
    hasher.update(trimmed.as_bytes());
    let mut num = hasher.finalize().to_vec();
    let mut chars = Vec::with_capacity(27);
    for _ in 0..27 {
        let mut rem: u32 = 0;
        for byte in &mut num {
            let val = (rem << 8) | (*byte as u32);
            *byte = (val / 62) as u8;
            rem = val % 62;
        }
        chars.push(BASE62_ALPHABET[rem as usize] as char);
    }
    chars.reverse();
    let suffix: String = chars.into_iter().collect();
    format!("call_{suffix}")
}

/// Strips inline base64 vision payloads from historical turns older than `active_window_turns`,
/// preserving CAS media reference provenance (`cas://...`) for KV-cache stability and bounded payload size.
pub fn dehydrate_aged_vision_parts(turns: &mut [WireTurnMessage], active_window_turns: usize) {
    let cutoff = turns.len().saturating_sub(active_window_turns);
    for turn in &mut turns[..cutoff] {
        if turn.inline_media.is_empty() {
            continue;
        }
        let drained: Vec<VisionMediaPart> = turn.inline_media.drain(..).collect();
        for (idx, media) in drained.into_iter().enumerate() {
            let cas_ref = if let Some(existing) = turn.cas_media_refs.get(idx) {
                existing.clone()
            } else {
                let mut hasher = Sha256::new();
                hasher.update(media.base64_data.as_bytes());
                let hex = format!("{:x}", hasher.finalize());
                let synthetic = format!("cas://sha256/{}", &hex[..24]);
                turn.cas_media_refs.push(synthetic.clone());
                synthetic
            };
            let marker = format!(
                "[Vision media dehydrated -> {cas_ref} ({})]",
                media.filename
            );
            if !turn.content.contains(&marker) {
                if !turn.content.trim().is_empty() {
                    turn.content.push('\n');
                }
                turn.content.push_str(&marker);
            }
        }
    }
}

fn is_gemini_thinking_signature_model(model: &str) -> bool {
    let lower = model.to_ascii_lowercase();
    lower.contains("gemini-2.5")
        || lower.contains("gemini-3")
        || lower.contains("gemini-4")
        || lower.contains("thinking")
}

fn matches_provider_opaque_block(
    target_provider: &str,
    source_provider: Option<&str>,
    block: &Value,
) -> bool {
    if let Some(src) = source_provider.map(str::trim).filter(|s| !s.is_empty()) {
        if canonical_provider_id(src) != canonical_provider_id(target_provider) {
            return false;
        }
    }
    match target_provider {
        "claude" => matches!(
            block.get("type").and_then(Value::as_str),
            Some("thinking" | "redacted_thinking")
        ),
        "gemini" => {
            block.get("thoughtSignature").is_some()
                || block.get("thought_signature").is_some()
                || block.get("thought").and_then(Value::as_bool) == Some(true)
        }
        "openai" | "openrouter" | "deepseek" => {
            block.get("reasoning_details").is_some()
                || block.get("encrypted_content").is_some()
                || block.get("reasoning_content").is_some()
                || matches!(
                    block.get("type").and_then(Value::as_str),
                    Some("reasoning" | "reasoning_details")
                )
        }
        _ => false,
    }
}

fn collapse_tool_calls_to_prose(
    tool_calls: &[WireToolCall],
    matched_results: &[Option<&WireTurnMessage>],
    reason: &str,
) -> String {
    let mut lines = vec![format!("[Prior Tool Observation ({reason})]")];
    for (idx, tc) in tool_calls.iter().enumerate() {
        let args_str = serde_json::to_string(&tc.arguments).unwrap_or_else(|_| "{}".to_string());
        if let Some(Some(res)) = matched_results.get(idx) {
            lines.push(format!(
                "- {}({}) => {}",
                tc.name,
                args_str,
                res.content.trim()
            ));
        } else {
            lines.push(format!(
                "- {}({}) [no inline tool output]",
                tc.name, args_str
            ));
        }
    }
    lines.join("\n")
}

/// Deterministic Cross-Model Switch Adapter:
/// - Dehydrates aged inline vision parts outside `active_multimodal_window_turns` while keeping CAS refs
/// - Filters foreign `provider_opaque_blocks` while restoring native `A` blocks on `A -> B -> A` switch-back
/// - Enforces contiguous `(assistant tool_calls, tool)` pairing & normalizes OpenAI IDs to `call_<27-base62>`
/// - Collapses foreign or unsigned Gemini 2.5+/3.x turns lacking `thoughtSignature` into clean structured prose
pub fn adapt_turns_for_target_provider(
    target_provider: &str,
    target_model: &str,
    raw_turns: &[WireTurnMessage],
    final_user_prompt: &str,
    active_multimodal_window_turns: usize,
) -> Vec<WireTurnMessage> {
    let mut working: Vec<WireTurnMessage> = raw_turns.to_vec();
    let trimmed_final = final_user_prompt.trim();
    if !trimmed_final.is_empty() {
        let merged_last = working.last_mut().is_some_and(|last| {
            let is_plain_user = !last.role.eq_ignore_ascii_case("assistant")
                && !last.role.eq_ignore_ascii_case("model")
                && !last.role.eq_ignore_ascii_case("tool")
                && last.tool_call_id.is_none()
                && last.tool_calls.is_empty();
            if is_plain_user {
                if !last.content.trim().is_empty() {
                    last.content.push_str("\n\n");
                }
                last.content.push_str(final_user_prompt);
                true
            } else {
                false
            }
        });
        if !merged_last {
            working.push(WireTurnMessage {
                role: "user".to_string(),
                content: final_user_prompt.to_string(),
                ..Default::default()
            });
        }
    }

    dehydrate_aged_vision_parts(&mut working, active_multimodal_window_turns);

    let is_openai_compat = !matches!(target_provider, "claude" | "gemini");
    let require_gemini_sig =
        target_provider == "gemini" && is_gemini_thinking_signature_model(target_model);

    let mut out: Vec<WireTurnMessage> = Vec::new();
    let mut i = 0;
    while i < working.len() {
        let raw = &working[i];
        if raw.role.eq_ignore_ascii_case("assistant") || raw.role.eq_ignore_ascii_case("model") {
            let kept_opaque: Vec<Value> = raw
                .provider_opaque_blocks
                .iter()
                .filter(|blk| {
                    matches_provider_opaque_block(target_provider, raw.provider_id.as_deref(), blk)
                })
                .cloned()
                .collect();

            // Gather contiguous `tool` result turns immediately following this assistant message.
            let mut j = i + 1;
            while j < working.len() && working[j].role.eq_ignore_ascii_case("tool") {
                j += 1;
            }
            let contiguous_tools = &working[i + 1..j];

            if !raw.tool_calls.is_empty() {
                let gemini_sig_ok = if require_gemini_sig {
                    raw.provider_id
                        .as_deref()
                        .is_some_and(|p| canonical_provider_id(p) == "gemini")
                        && raw.tool_calls.iter().all(|tc| {
                            tc.thought_signature
                                .as_deref()
                                .is_some_and(|s| !s.trim().is_empty())
                        })
                } else {
                    true
                };

                if !gemini_sig_ok {
                    let matched_refs: Vec<Option<&WireTurnMessage>> = raw
                        .tool_calls
                        .iter()
                        .map(|tc| {
                            contiguous_tools.iter().find(|tr| {
                                tr.tool_call_id.as_deref().is_some_and(|tid| {
                                    tid == tc.id
                                        || normalize_openai_tool_call_id(tid)
                                            == normalize_openai_tool_call_id(&tc.id)
                                })
                            })
                        })
                        .collect();
                    let obs = collapse_tool_calls_to_prose(
                        &raw.tool_calls,
                        &matched_refs,
                        "foreign_or_unsigned_gemini_turn",
                    );
                    let mut content = raw.content.trim().to_string();
                    if !content.is_empty() {
                        content.push_str("\n\n");
                    }
                    content.push_str(&obs);
                    out.push(WireTurnMessage {
                        role: "assistant".to_string(),
                        content,
                        provider_id: raw.provider_id.clone(),
                        model_id: raw.model_id.clone(),
                        ..Default::default()
                    });
                    i = j;
                    continue;
                }

                // Pair tool_calls with contiguous tool turns.
                let mut paired_calls: Vec<WireToolCall> = Vec::new();
                let mut paired_tools: Vec<WireTurnMessage> = Vec::new();
                let mut used_tool_indices = vec![false; contiguous_tools.len()];
                let mut unpaired_calls: Vec<WireToolCall> = Vec::new();

                for tc in &raw.tool_calls {
                    let mut matched_idx = None;
                    for (t_idx, tr) in contiguous_tools.iter().enumerate() {
                        if used_tool_indices[t_idx] {
                            continue;
                        }
                        let tid_matches = tr.tool_call_id.as_deref().is_some_and(|tid| {
                            tid == tc.id
                                || normalize_openai_tool_call_id(tid)
                                    == normalize_openai_tool_call_id(&tc.id)
                        });
                        if tid_matches {
                            matched_idx = Some(t_idx);
                            break;
                        }
                    }
                    if let Some(t_idx) = matched_idx {
                        used_tool_indices[t_idx] = true;
                        let effective_id = if is_openai_compat {
                            normalize_openai_tool_call_id(&tc.id)
                        } else {
                            tc.id.clone()
                        };
                        let mut adapted_call = tc.clone();
                        adapted_call.id = effective_id.clone();
                        paired_calls.push(adapted_call);

                        let mut adapted_res = contiguous_tools[t_idx].clone();
                        adapted_res.role = "tool".to_string();
                        adapted_res.tool_call_id = Some(effective_id);
                        if adapted_res.tool_name.is_none() {
                            adapted_res.tool_name = Some(tc.name.clone());
                        }
                        paired_tools.push(adapted_res);
                    } else {
                        unpaired_calls.push(tc.clone());
                    }
                }

                let mut content = raw.content.trim().to_string();
                if !unpaired_calls.is_empty() {
                    let none_refs = vec![None; unpaired_calls.len()];
                    let obs = collapse_tool_calls_to_prose(
                        &unpaired_calls,
                        &none_refs,
                        "unpaired_tool_call",
                    );
                    if !content.is_empty() {
                        content.push_str("\n\n");
                    }
                    content.push_str(&obs);
                }

                if !content.is_empty() || !paired_calls.is_empty() || !kept_opaque.is_empty() {
                    out.push(WireTurnMessage {
                        role: "assistant".to_string(),
                        content,
                        provider_id: raw.provider_id.clone(),
                        model_id: raw.model_id.clone(),
                        provider_opaque_blocks: kept_opaque,
                        tool_calls: paired_calls,
                        ..Default::default()
                    });
                }
                for pt in paired_tools {
                    out.push(pt);
                }
                for (t_idx, tr) in contiguous_tools.iter().enumerate() {
                    if !used_tool_indices[t_idx] {
                        let obs = format!(
                            "[Orphan tool result ({}): {}]",
                            tr.tool_name.as_deref().unwrap_or("tool"),
                            tr.content.trim()
                        );
                        out.push(WireTurnMessage {
                            role: "user".to_string(),
                            content: obs,
                            ..Default::default()
                        });
                    }
                }
                i = j;
                continue;
            }

            let text = raw.content.trim();
            if text.is_empty() && kept_opaque.is_empty() {
                i += 1;
                continue;
            }
            if let Some(last) = out.last_mut() {
                if last.role == "assistant"
                    && last.tool_calls.is_empty()
                    && last.provider_opaque_blocks.is_empty()
                    && kept_opaque.is_empty()
                {
                    if !last.content.is_empty() && !text.is_empty() {
                        last.content.push_str("\n\n");
                    }
                    last.content.push_str(text);
                    i += 1;
                    continue;
                }
            }
            out.push(WireTurnMessage {
                role: "assistant".to_string(),
                content: text.to_string(),
                provider_id: raw.provider_id.clone(),
                model_id: raw.model_id.clone(),
                provider_opaque_blocks: kept_opaque,
                ..Default::default()
            });
            i += 1;
        } else if raw.role.eq_ignore_ascii_case("tool") {
            let obs = format!(
                "[Orphan tool result ({}): {}]",
                raw.tool_name.as_deref().unwrap_or("tool"),
                raw.content.trim()
            );
            if let Some(last) = out.last_mut() {
                if last.role == "user" {
                    if !last.content.is_empty() {
                        last.content.push_str("\n\n");
                    }
                    last.content.push_str(&obs);
                    i += 1;
                    continue;
                }
            }
            out.push(WireTurnMessage {
                role: "user".to_string(),
                content: obs,
                ..Default::default()
            });
            i += 1;
        } else {
            let text = raw.content.trim();
            if text.is_empty() && raw.inline_media.is_empty() && raw.cas_media_refs.is_empty() {
                i += 1;
                continue;
            }
            if let Some(last) = out.last_mut() {
                if last.role == "user" {
                    if !last.content.is_empty() && !text.is_empty() {
                        last.content.push_str("\n\n");
                    }
                    last.content.push_str(text);
                    last.inline_media.extend(raw.inline_media.iter().cloned());
                    last.cas_media_refs
                        .extend(raw.cas_media_refs.iter().cloned());
                    i += 1;
                    continue;
                }
            }
            out.push(WireTurnMessage {
                role: "user".to_string(),
                content: text.to_string(),
                cas_media_refs: raw.cas_media_refs.clone(),
                inline_media: raw.inline_media.clone(),
                ..Default::default()
            });
            i += 1;
        }
    }
    out
}

fn normalize_tool_schema(schema: &Value) -> Value {
    match schema {
        Value::Object(map) if !map.is_empty() => schema.clone(),
        _ => json!({ "type": "object", "properties": {} }),
    }
}

fn sanitize_gemini_schema(schema: &Value) -> Value {
    match schema {
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                if matches!(k.as_str(), "$schema" | "additionalProperties") {
                    continue;
                }
                out.insert(k.clone(), sanitize_gemini_schema(v));
            }
            if out.is_empty() {
                json!({ "type": "object", "properties": {} })
            } else {
                Value::Object(out)
            }
        }
        Value::Array(arr) => Value::Array(arr.iter().map(sanitize_gemini_schema).collect()),
        other => other.clone(),
    }
}

fn push_or_merge_gemini_content(contents: &mut Vec<Value>, role: &str, mut parts: Vec<Value>) {
    if parts.is_empty() {
        return;
    }
    if let Some(last) = contents.last_mut() {
        if last.get("role").and_then(Value::as_str) == Some(role) {
            if let Some(existing_parts) = last.get_mut("parts").and_then(Value::as_array_mut) {
                existing_parts.append(&mut parts);
                return;
            }
        }
    }
    contents.push(json!({ "role": role, "parts": parts }));
}

fn claude_content_to_blocks(content: Value) -> Vec<Value> {
    match content {
        Value::Array(arr) => arr,
        Value::String(s) => {
            if s.is_empty() {
                Vec::new()
            } else {
                vec![json!({ "type": "text", "text": s })]
            }
        }
        _ => Vec::new(),
    }
}

fn push_or_merge_claude_message(messages: &mut Vec<Value>, role: &str, new_content: Value) {
    if let Some(last) = messages.last_mut() {
        if last.get("role").and_then(Value::as_str) == Some(role) {
            let mut merged = claude_content_to_blocks(
                last.get("content")
                    .cloned()
                    .unwrap_or(Value::Array(Vec::new())),
            );
            merged.extend(claude_content_to_blocks(new_content));
            if let Some(obj) = last.as_object_mut() {
                obj.insert("content".to_string(), Value::Array(merged));
            }
            return;
        }
    }
    messages.push(json!({ "role": role, "content": new_content }));
}

/// Builds provider-specific wire payloads supporting real multi-turn `messages[]` / `contents[]`,
/// Vision media parts, extended hybrid TTL (`1h` static / `5m` tail), and session-scoped keys.
pub fn build_provider_wire_payload_with_context(
    provider: &str,
    model: &str,
    prompt: &str,
    cache_strategy: CacheStrategy,
    cache_hints: Option<&PromptCacheHints>,
    reasoning_effort: Option<&str>,
    wire_ctx: Option<&ByokWireContext>,
) -> Value {
    let effort_norm = reasoning_effort
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s != "auto" && s != "default");
    let zone1_opt = cache_hints
        .and_then(|h| h.zone1_static_prefix.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let history_opt = cache_hints
        .and_then(|h| h.history_breakpoint_block.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let combined_user_prompt = || -> String {
        if let Some(hist) = history_opt {
            if !prompt.contains(hist) {
                return format!("{hist}\n\n{prompt}");
            }
        }
        prompt.to_string()
    };

    let media_parts = wire_ctx.map(|c| c.media_parts.as_slice()).unwrap_or(&[]);
    let wire_tools = wire_ctx.map(|c| c.tools.as_slice()).unwrap_or(&[]);
    let active_mm_window = wire_ctx
        .and_then(|c| c.active_multimodal_window_turns)
        .unwrap_or(DEFAULT_ACTIVE_MULTIMODAL_WINDOW_TURNS);
    let multi_turns = wire_ctx
        .filter(|c| !c.multi_turn_messages.is_empty())
        .map(|c| {
            adapt_turns_for_target_provider(
                provider,
                model,
                &c.multi_turn_messages,
                prompt,
                active_mm_window,
            )
        });
    let extended_ttl = wire_ctx.is_some_and(|c| c.enable_extended_ttl);
    let gemini_implicit_default = wire_ctx.is_some_and(|c| c.prefer_gemini_implicit_default);

    match provider {
        "gemini" => {
            let mut obj = serde_json::Map::new();
            let mut has_cached_content = false;
            if cache_strategy == CacheStrategy::GeminiCachedContent && !gemini_implicit_default {
                if let Some(handle) = cache_hints
                    .and_then(|h| h.cached_content_name.as_deref())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    obj.insert("cachedContent".to_string(), json!(handle));
                    has_cached_content = true;
                }
            }
            // Gemini API rejects requests that specify both `cachedContent` and `systemInstruction` (HTTP 400).
            // Omit `systemInstruction` whenever `cachedContent` is attached; include it on uncached/implicit calls.
            if !has_cached_content {
                if let Some(z1) = zone1_opt {
                    obj.insert(
                        "systemInstruction".to_string(),
                        json!({ "parts": [{ "text": z1 }] }),
                    );
                }
            }
            if !wire_tools.is_empty() {
                let decls: Vec<Value> = wire_tools
                    .iter()
                    .map(|t| {
                        json!({
                            "name": t.name,
                            "description": t.description,
                            "parameters": sanitize_gemini_schema(&normalize_tool_schema(&t.input_schema)),
                        })
                    })
                    .collect();
                obj.insert(
                    "tools".to_string(),
                    json!([{ "functionDeclarations": decls }]),
                );
            }
            if let Some(ref eff) = effort_norm {
                let lower_model = model.to_ascii_lowercase();
                if lower_model.contains("gemini-3") || lower_model.contains("gemini-4") {
                    let level = match eff.as_str() {
                        "none" | "minimal" => "MINIMAL",
                        "low" => "LOW",
                        "high" | "xhigh" | "max" | "ultra" => "HIGH",
                        _ => "MEDIUM",
                    };
                    obj.insert(
                        "generationConfig".to_string(),
                        json!({ "thinkingConfig": { "thinkingLevel": level } }),
                    );
                } else if lower_model.contains("gemini-2.5") || lower_model.contains("thinking") {
                    let budget: u32 = match eff.as_str() {
                        "none" | "minimal" => {
                            if lower_model.contains("flash") {
                                0
                            } else {
                                1024
                            }
                        }
                        "low" => 1024,
                        "high" | "xhigh" | "max" | "ultra" => 24576,
                        _ => 8192,
                    };
                    obj.insert(
                        "generationConfig".to_string(),
                        json!({ "thinkingConfig": { "thinkingBudget": budget } }),
                    );
                }
            }
            let append_gemini_media_slice = |parts: &mut Vec<Value>, slice: &[VisionMediaPart]| {
                for m in slice {
                    parts.push(json!({
                        "inlineData": {
                            "mimeType": m.mime_type,
                            "data": m.base64_data,
                        }
                    }));
                }
            };
            if let Some(ref turns) = multi_turns {
                let last_idx = turns.len().saturating_sub(1);
                let mut contents: Vec<Value> = Vec::new();
                let mut idx = 0;
                while idx < turns.len() {
                    let t = &turns[idx];
                    if t.role == "tool" {
                        let mut parts = Vec::new();
                        while idx < turns.len() && turns[idx].role == "tool" {
                            let tr = &turns[idx];
                            parts.push(json!({
                                "functionResponse": {
                                    "name": tr.tool_name.as_deref().unwrap_or("tool"),
                                    "response": { "result": tr.content },
                                }
                            }));
                            idx += 1;
                        }
                        push_or_merge_gemini_content(&mut contents, "user", parts);
                        continue;
                    }
                    let gem_role = if t.role == "assistant" {
                        "model"
                    } else {
                        "user"
                    };
                    let mut parts: Vec<Value> = Vec::new();
                    let mut opaque_has_visible_text = false;
                    if t.role == "assistant" {
                        for blk in &t.provider_opaque_blocks {
                            if blk.get("functionCall").is_none() {
                                if blk
                                    .get("text")
                                    .and_then(Value::as_str)
                                    .is_some_and(|s| !s.trim().is_empty())
                                    && blk.get("thought").and_then(Value::as_bool) != Some(true)
                                {
                                    opaque_has_visible_text = true;
                                }
                                parts.push(blk.clone());
                            }
                        }
                    }
                    if (!t.content.is_empty() && !opaque_has_visible_text)
                        || (t.tool_calls.is_empty() && parts.is_empty())
                    {
                        parts.push(json!({ "text": t.content }));
                    }
                    for tc in &t.tool_calls {
                        let mut fc_part = serde_json::Map::new();
                        fc_part.insert(
                            "functionCall".into(),
                            json!({ "name": tc.name, "args": tc.arguments }),
                        );
                        if let Some(ref sig) = tc.thought_signature {
                            fc_part.insert("thoughtSignature".into(), json!(sig));
                        }
                        parts.push(Value::Object(fc_part));
                    }
                    if t.role == "user" {
                        append_gemini_media_slice(&mut parts, &t.inline_media);
                        if idx == last_idx {
                            append_gemini_media_slice(&mut parts, media_parts);
                        }
                    }
                    push_or_merge_gemini_content(&mut contents, gem_role, parts);
                    idx += 1;
                }
                obj.insert("contents".to_string(), Value::Array(contents));
            } else {
                let mut parts = vec![json!({ "text": combined_user_prompt() })];
                append_gemini_media_slice(&mut parts, media_parts);
                obj.insert(
                    "contents".to_string(),
                    json!([{ "role": "user", "parts": parts }]),
                );
            }
            Value::Object(obj)
        }
        "claude" => {
            let claude_thinking_safe = multi_turns.as_ref().is_none_or(|turns| {
                turns.iter().all(|t| {
                    t.role != "assistant"
                        || t.tool_calls.is_empty()
                        || t.provider_opaque_blocks.iter().any(|b| {
                            matches!(
                                b.get("type").and_then(Value::as_str),
                                Some("thinking" | "redacted_thinking")
                            )
                        })
                })
            });
            let thinking_budget: Option<u32> = if claude_thinking_safe {
                effort_norm.as_deref().and_then(|eff| match eff {
                    "none" | "minimal" => None,
                    "low" => Some(2048),
                    "medium" => Some(8192),
                    "high" | "xhigh" => Some(16384),
                    "max" | "ultra" => Some(32768),
                    _ => None,
                })
            } else {
                None
            };
            let max_tokens = thinking_budget.map_or(2048, |b| b + 4096);
            let append_claude_media_slice = |blocks: &mut Vec<Value>, slice: &[VisionMediaPart]| {
                for m in slice {
                    blocks.push(json!({
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": m.mime_type,
                            "data": m.base64_data,
                        }
                    }));
                }
            };
            let build_claude_tools = || -> Vec<Value> {
                wire_tools
                    .iter()
                    .map(|t| {
                        json!({
                            "name": t.name,
                            "description": t.description,
                            "input_schema": normalize_tool_schema(&t.input_schema),
                        })
                    })
                    .collect()
            };
            let render_claude_turns = |turns: &[WireTurnMessage], use_bp: bool| -> Vec<Value> {
                let len = turns.len();
                let bp_idx = if use_bp && len >= 2 {
                    Some(len - 2)
                } else {
                    None
                };
                let mut messages: Vec<Value> = Vec::new();
                let mut idx = 0;
                while idx < len {
                    let t = &turns[idx];
                    if t.role == "tool" {
                        let mut blocks = Vec::new();
                        let mut includes_bp = false;
                        while idx < len && turns[idx].role == "tool" {
                            if bp_idx == Some(idx) {
                                includes_bp = true;
                            }
                            let tr = &turns[idx];
                            blocks.push(json!({
                                "type": "tool_result",
                                "tool_use_id": tr.tool_call_id.as_deref().unwrap_or(""),
                                "content": tr.content,
                            }));
                            idx += 1;
                        }
                        if includes_bp {
                            if let Some(Value::Object(last_blk)) = blocks.last_mut() {
                                last_blk
                                    .insert("cache_control".into(), json!({ "type": "ephemeral" }));
                            }
                        }
                        push_or_merge_claude_message(&mut messages, "user", Value::Array(blocks));
                        continue;
                    }
                    let is_bp = bp_idx == Some(idx);
                    let is_last_user = idx + 1 == len && t.role == "user";
                    if t.role == "assistant" {
                        if !t.provider_opaque_blocks.is_empty() || !t.tool_calls.is_empty() || is_bp
                        {
                            let mut blocks: Vec<Value> = Vec::new();
                            blocks.extend(t.provider_opaque_blocks.iter().cloned());
                            let has_text = !t.content.trim().is_empty()
                                || (t.tool_calls.is_empty() && blocks.is_empty());
                            if has_text {
                                let mut tb = serde_json::Map::new();
                                tb.insert("type".into(), json!("text"));
                                tb.insert("text".into(), json!(t.content));
                                if is_bp && t.tool_calls.is_empty() {
                                    tb.insert(
                                        "cache_control".into(),
                                        json!({ "type": "ephemeral" }),
                                    );
                                }
                                blocks.push(Value::Object(tb));
                            }
                            for (tc_idx, tc) in t.tool_calls.iter().enumerate() {
                                let mut tu = serde_json::Map::new();
                                tu.insert("type".into(), json!("tool_use"));
                                tu.insert("id".into(), json!(tc.id));
                                tu.insert("name".into(), json!(tc.name));
                                tu.insert("input".into(), tc.arguments.clone());
                                if is_bp && tc_idx + 1 == t.tool_calls.len() {
                                    tu.insert(
                                        "cache_control".into(),
                                        json!({ "type": "ephemeral" }),
                                    );
                                }
                                blocks.push(Value::Object(tu));
                            }
                            push_or_merge_claude_message(
                                &mut messages,
                                "assistant",
                                Value::Array(blocks),
                            );
                        } else {
                            push_or_merge_claude_message(
                                &mut messages,
                                "assistant",
                                json!(t.content),
                            );
                        }
                    } else {
                        let needs_blocks = is_bp
                            || !t.inline_media.is_empty()
                            || (is_last_user && !media_parts.is_empty());
                        if needs_blocks {
                            let mut text_block = serde_json::Map::new();
                            text_block.insert("type".into(), json!("text"));
                            text_block.insert("text".into(), json!(t.content));
                            if is_bp {
                                text_block
                                    .insert("cache_control".into(), json!({ "type": "ephemeral" }));
                            }
                            let mut blocks = vec![Value::Object(text_block)];
                            append_claude_media_slice(&mut blocks, &t.inline_media);
                            if is_last_user {
                                append_claude_media_slice(&mut blocks, media_parts);
                            }
                            push_or_merge_claude_message(
                                &mut messages,
                                "user",
                                Value::Array(blocks),
                            );
                        } else {
                            push_or_merge_claude_message(&mut messages, "user", json!(t.content));
                        }
                    }
                    idx += 1;
                }
                messages
            };
            if cache_strategy == CacheStrategy::AnthropicEphemeral {
                let mut obj = serde_json::Map::new();
                obj.insert("model".to_string(), json!(model));
                obj.insert("max_tokens".to_string(), json!(max_tokens));
                if let Some(budget) = thinking_budget {
                    obj.insert(
                        "thinking".to_string(),
                        json!({ "type": "enabled", "budget_tokens": budget }),
                    );
                }
                if let Some(z1) = zone1_opt {
                    let cc = if extended_ttl && model.to_ascii_lowercase().starts_with("claude-") {
                        json!({ "type": "ephemeral", "ttl": "1h" })
                    } else {
                        json!({ "type": "ephemeral" })
                    };
                    obj.insert(
                        "system".to_string(),
                        json!([{
                            "type": "text",
                            "text": z1,
                            "cache_control": cc
                        }]),
                    );
                }
                if !wire_tools.is_empty() {
                    obj.insert("tools".to_string(), Value::Array(build_claude_tools()));
                }
                if let Some(ref turns) = multi_turns {
                    obj.insert(
                        "messages".to_string(),
                        Value::Array(render_claude_turns(turns, true)),
                    );
                } else {
                    let mut user_blocks = Vec::new();
                    if let Some(hist) = history_opt {
                        user_blocks.push(json!({
                            "type": "text",
                            "text": hist,
                            "cache_control": { "type": "ephemeral" }
                        }));
                    }
                    user_blocks.push(json!({
                        "type": "text",
                        "text": prompt
                    }));
                    append_claude_media_slice(&mut user_blocks, media_parts);
                    obj.insert(
                        "messages".to_string(),
                        json!([{ "role": "user", "content": user_blocks }]),
                    );
                }
                Value::Object(obj)
            } else {
                let mut obj = serde_json::Map::new();
                obj.insert("model".to_string(), json!(model));
                obj.insert("max_tokens".to_string(), json!(max_tokens));
                if let Some(budget) = thinking_budget {
                    obj.insert(
                        "thinking".to_string(),
                        json!({ "type": "enabled", "budget_tokens": budget }),
                    );
                }
                if let Some(z1) = zone1_opt {
                    obj.insert("system".to_string(), json!(z1));
                }
                if !wire_tools.is_empty() {
                    obj.insert("tools".to_string(), Value::Array(build_claude_tools()));
                }
                if let Some(ref turns) = multi_turns {
                    obj.insert(
                        "messages".to_string(),
                        Value::Array(render_claude_turns(turns, false)),
                    );
                } else if !media_parts.is_empty() {
                    let mut blocks =
                        vec![json!({ "type": "text", "text": combined_user_prompt() })];
                    append_claude_media_slice(&mut blocks, media_parts);
                    obj.insert(
                        "messages".to_string(),
                        json!([{ "role": "user", "content": blocks }]),
                    );
                } else {
                    obj.insert(
                        "messages".to_string(),
                        json!([{ "role": "user", "content": combined_user_prompt() }]),
                    );
                }
                Value::Object(obj)
            }
        }
        _ => {
            let mut obj = serde_json::Map::new();
            obj.insert("model".to_string(), json!(model));
            let is_openrouter_anthropic =
                provider == "openrouter" && cache_strategy == CacheStrategy::AnthropicEphemeral;
            let append_openai_media_slice = |parts: &mut Vec<Value>, slice: &[VisionMediaPart]| {
                for m in slice {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{};base64,{}", m.mime_type, m.base64_data)
                        }
                    }));
                }
            };
            let mut messages = Vec::new();
            if let Some(z1) = zone1_opt {
                if is_openrouter_anthropic {
                    messages.push(json!({
                        "role": "system",
                        "content": [{ "type": "text", "text": z1, "cache_control": { "type": "ephemeral" } }]
                    }));
                } else {
                    messages.push(json!({ "role": "system", "content": z1 }));
                }
            }
            if let Some(ref turns) = multi_turns {
                let len = turns.len();
                let bp_idx = if is_openrouter_anthropic && len >= 2 {
                    Some(len - 2)
                } else {
                    None
                };
                for (idx, t) in turns.iter().enumerate() {
                    let is_last_user = idx + 1 == len && t.role == "user";
                    if t.role == "tool" {
                        messages.push(json!({
                            "role": "tool",
                            "tool_call_id": t.tool_call_id.as_deref().unwrap_or(""),
                            "content": t.content,
                        }));
                    } else if t.role == "assistant" {
                        let mut msg = serde_json::Map::new();
                        msg.insert("role".into(), json!("assistant"));
                        if bp_idx == Some(idx) {
                            msg.insert(
                                "content".into(),
                                json!([{ "type": "text", "text": t.content, "cache_control": { "type": "ephemeral" } }]),
                            );
                        } else if t.content.is_empty() && !t.tool_calls.is_empty() {
                            msg.insert("content".into(), Value::Null);
                        } else {
                            msg.insert("content".into(), json!(t.content));
                        }
                        if !t.tool_calls.is_empty() {
                            let tc_json: Vec<Value> = t
                                .tool_calls
                                .iter()
                                .map(|tc| {
                                    let args_str = serde_json::to_string(&tc.arguments)
                                        .unwrap_or_else(|_| "{}".to_string());
                                    json!({
                                        "id": tc.id,
                                        "type": "function",
                                        "function": {
                                            "name": tc.name,
                                            "arguments": args_str,
                                        }
                                    })
                                })
                                .collect();
                            msg.insert("tool_calls".into(), Value::Array(tc_json));
                        }
                        for blk in &t.provider_opaque_blocks {
                            if let Some(rd) = blk.get("reasoning_details") {
                                msg.insert("reasoning_details".into(), rd.clone());
                            }
                            if let Some(rc) = blk.get("reasoning_content") {
                                msg.insert("reasoning_content".into(), rc.clone());
                            }
                            if let Some(enc) = blk.get("encrypted_content") {
                                msg.insert("encrypted_content".into(), enc.clone());
                            }
                        }
                        messages.push(Value::Object(msg));
                    } else if bp_idx == Some(idx) {
                        let mut parts = vec![
                            json!({ "type": "text", "text": t.content, "cache_control": { "type": "ephemeral" } }),
                        ];
                        append_openai_media_slice(&mut parts, &t.inline_media);
                        messages.push(json!({ "role": "user", "content": parts }));
                    } else if !t.inline_media.is_empty()
                        || (is_last_user && !media_parts.is_empty())
                    {
                        let mut parts = vec![json!({ "type": "text", "text": t.content })];
                        append_openai_media_slice(&mut parts, &t.inline_media);
                        if is_last_user {
                            append_openai_media_slice(&mut parts, media_parts);
                        }
                        messages.push(json!({ "role": "user", "content": parts }));
                    } else {
                        messages.push(json!({ "role": "user", "content": t.content }));
                    }
                }
            } else if !media_parts.is_empty() {
                let mut parts = vec![json!({ "type": "text", "text": combined_user_prompt() })];
                append_openai_media_slice(&mut parts, media_parts);
                messages.push(json!({ "role": "user", "content": parts }));
            } else if is_openrouter_anthropic {
                let mut parts = Vec::new();
                if let Some(hist) = history_opt {
                    parts.push(json!({ "type": "text", "text": hist, "cache_control": { "type": "ephemeral" } }));
                }
                parts.push(json!({ "type": "text", "text": prompt }));
                messages.push(json!({ "role": "user", "content": parts }));
            } else {
                messages.push(json!({ "role": "user", "content": combined_user_prompt() }));
            }
            obj.insert("messages".to_string(), Value::Array(messages));
            if !wire_tools.is_empty() {
                let oai_tools: Vec<Value> = wire_tools
                    .iter()
                    .map(|t| {
                        json!({
                            "type": "function",
                            "function": {
                                "name": t.name,
                                "description": t.description,
                                "parameters": normalize_tool_schema(&t.input_schema),
                            }
                        })
                    })
                    .collect();
                obj.insert("tools".to_string(), Value::Array(oai_tools));
            }
            if let Some(ref eff) = effort_norm {
                let lower_model = model.to_ascii_lowercase();
                if matches!(provider, "openai" | "openrouter")
                    && (lower_model.starts_with("o1")
                        || lower_model.starts_with("o3")
                        || lower_model.starts_with("o4")
                        || lower_model.contains("gpt-5"))
                {
                    let mapped = match eff.as_str() {
                        "low" | "minimal" => "low",
                        "high" | "xhigh" | "max" | "ultra" => "high",
                        _ => "medium",
                    };
                    obj.insert("reasoning_effort".to_string(), json!(mapped));
                }
            }
            if cache_strategy == CacheStrategy::OpenaiCacheKey {
                if let Some(hints) = cache_hints {
                    let prefix_hash = wire_ctx
                        .and_then(|c| c.zone1_prefix_sha256.as_deref())
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or(&hints.catalog_sha256);
                    let key = if let Some(sid) = wire_ctx.and_then(|c| c.session_id.as_deref()) {
                        format_openai_prompt_cache_key_scoped(
                            &hints.project_id,
                            Some(sid),
                            prefix_hash,
                        )
                    } else {
                        format_openai_prompt_cache_key(&hints.project_id, &hints.catalog_sha256)
                    };
                    obj.insert("prompt_cache_key".to_string(), json!(key));
                    if extended_ttl && provider == "openai" {
                        obj.insert("prompt_cache_retention".to_string(), json!("24h"));
                    }
                }
            }
            Value::Object(obj)
        }
    }
}

/// Extracts Zero-PII cache & real input/output token usage counters from provider JSON responses.
pub fn extract_cache_telemetry_from_provider_json(
    provider: &str,
    body: Option<&Value>,
    cache_strategy: CacheStrategy,
    fallback_uncached: bool,
) -> PromptCacheTelemetry {
    let mut cache_read_tokens = 0u64;
    let mut cache_creation_tokens = 0u64;
    let mut input_tokens = 0u64;
    let mut output_tokens = 0u64;
    let mut has_usage_obj = false;
    if let Some(v) = body {
        match provider {
            "claude" => {
                if let Some(usage) = v.get("usage") {
                    has_usage_obj = true;
                    cache_read_tokens = usage
                        .get("cache_read_input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    cache_creation_tokens = usage
                        .get("cache_creation_input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let base_in = usage
                        .get("input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    input_tokens = base_in
                        .saturating_add(cache_read_tokens)
                        .saturating_add(cache_creation_tokens);
                    output_tokens = usage
                        .get("output_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                }
            }
            "gemini" => {
                if let Some(usage) = v.get("usageMetadata") {
                    has_usage_obj = true;
                    cache_read_tokens = usage
                        .get("cachedContentTokenCount")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    input_tokens = usage
                        .get("promptTokenCount")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    output_tokens = usage
                        .get("candidatesTokenCount")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                }
            }
            _ => {
                if let Some(usage) = v.get("usage") {
                    has_usage_obj = true;
                    cache_read_tokens = usage
                        .get("prompt_tokens_details")
                        .and_then(|d| d.get("cached_tokens"))
                        .and_then(Value::as_u64)
                        .or_else(|| usage.get("cache_read_tokens").and_then(Value::as_u64))
                        .or_else(|| usage.get("prompt_cache_hit_tokens").and_then(Value::as_u64))
                        .unwrap_or(0);
                    cache_creation_tokens = usage
                        .get("cache_creation_tokens")
                        .and_then(Value::as_u64)
                        .or_else(|| {
                            usage
                                .get("prompt_cache_miss_tokens")
                                .and_then(Value::as_u64)
                        })
                        .unwrap_or(0);
                    input_tokens = usage
                        .get("prompt_tokens")
                        .and_then(Value::as_u64)
                        .or_else(|| usage.get("input_tokens").and_then(Value::as_u64))
                        .unwrap_or(0);
                    output_tokens = usage
                        .get("completion_tokens")
                        .and_then(Value::as_u64)
                        .or_else(|| usage.get("output_tokens").and_then(Value::as_u64))
                        .unwrap_or(0);
                }
            }
        }
    }
    PromptCacheTelemetry {
        cache_strategy: cache_strategy.as_db_str().to_string(),
        cache_read_tokens,
        cache_creation_tokens,
        fallback_uncached,
        input_tokens,
        output_tokens,
        telemetry_source: if has_usage_obj {
            "provider_actual".to_string()
        } else {
            "estimated".to_string()
        },
    }
}

#[derive(Clone)]
pub struct ByokGatewayRouter {
    cooldowns: CooldownTracker,
    allow_loopback_test_endpoints: bool,
    allow_cross_provider_failover: bool,
    model_registry: Vec<ModelRegistryEntry>,
    gemini_cache_registry: GeminiCacheHandleRegistry,
}

impl Default for ByokGatewayRouter {
    fn default() -> Self {
        Self::new(CooldownTracker::new())
    }
}

impl ByokGatewayRouter {
    pub fn new(cooldowns: CooldownTracker) -> Self {
        Self {
            cooldowns,
            allow_loopback_test_endpoints: false,
            allow_cross_provider_failover: false,
            model_registry: builtin_seed_models(),
            gemini_cache_registry: shared_gemini_cache_registry(),
        }
    }

    /// Creates a router allowing loopback mock endpoints for cloud providers in offline tests.
    pub fn with_loopback_test_endpoints(cooldowns: CooldownTracker) -> Self {
        Self {
            cooldowns,
            allow_loopback_test_endpoints: true,
            allow_cross_provider_failover: false,
            model_registry: builtin_seed_models(),
            gemini_cache_registry: GeminiCacheHandleRegistry::new(),
        }
    }

    /// Controls opt-in cross-provider BYOK failover (`AccountSwitchPolicy::ManualOnly` still strictly forbids same-provider rotation).
    pub fn with_cross_provider_failover(mut self, allow: bool) -> Self {
        self.allow_cross_provider_failover = allow;
        self
    }

    pub fn allow_cross_provider_failover(&self) -> bool {
        self.allow_cross_provider_failover
    }

    pub fn account_switch_policy(&self) -> AccountSwitchPolicy {
        AccountSwitchPolicy::ManualOnly
    }

    /// Attaches live dynamic model registry entries (e.g. loaded from SQLite `model_registry_profiles`).
    pub fn with_model_registry(mut self, entries: Vec<ModelRegistryEntry>) -> Self {
        if !entries.is_empty() {
            self.model_registry = entries;
        }
        self
    }

    /// Attaches an explicit `GeminiCacheHandleRegistry` (defaults to process-shared registry in production).
    pub fn with_gemini_cache_registry(mut self, registry: GeminiCacheHandleRegistry) -> Self {
        self.gemini_cache_registry = registry;
        self
    }

    pub fn cooldowns(&self) -> &CooldownTracker {
        &self.cooldowns
    }

    pub fn model_registry(&self) -> &[ModelRegistryEntry] {
        &self.model_registry
    }

    pub fn gemini_cache_registry(&self) -> &GeminiCacheHandleRegistry {
        &self.gemini_cache_registry
    }

    async fn resolve_or_create_gemini_cached_content(
        &self,
        tenant_id: &str,
        cred: &ByokCredential,
        model: &str,
        hints: &PromptCacheHints,
        prefix_key_override: Option<&str>,
        timeout: Duration,
    ) -> Option<String> {
        if let Some(existing) = hints
            .cached_content_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(existing.to_string());
        }
        let zone1 = hints
            .zone1_static_prefix
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())?;
        let key_sha = prefix_key_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&hints.catalog_sha256);
        if self.gemini_cache_registry.is_negatively_cached(
            tenant_id,
            &hints.project_id,
            model,
            key_sha,
        ) {
            return None;
        }
        if let Some(live_handle) =
            self.gemini_cache_registry
                .get_live(tenant_id, &hints.project_id, model, key_sha)
        {
            return Some(live_handle);
        }

        let create_endpoint = resolve_gemini_cached_contents_endpoint(cred);
        let (pinned_host, pinned_addr) = resolve_and_pin_provider_endpoint(
            &create_endpoint,
            "gemini",
            self.allow_loopback_test_endpoints,
        )
        .await
        .ok()?;
        let create_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .resolve(&pinned_host, pinned_addr)
            .timeout(timeout)
            .build()
            .ok()?;

        let create_payload =
            build_gemini_cached_content_create_payload(&GeminiCachedContentCreateRequest {
                model: model.to_string(),
                display_name: format_openai_prompt_cache_key(&hints.project_id, key_sha),
                system_instruction: zone1.to_string(),
                ttl_secs: DEFAULT_GEMINI_CACHE_TTL_SECS,
            });
        let resp = Self::build_request_builder(&create_client, "gemini", &create_endpoint, cred)
            .json(&create_payload)
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            if resp.status().as_u16() == 400 {
                self.gemini_cache_registry.record_negative(
                    tenant_id,
                    &hints.project_id,
                    model,
                    key_sha,
                    600,
                );
            }
            return None;
        }
        let body_text = read_bounded_response_text(resp).await.ok()?;
        let parsed = serde_json::from_str::<Value>(&body_text).ok()?;
        let handle_name = parsed
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())?
            .to_string();
        self.gemini_cache_registry.insert(
            tenant_id,
            &hints.project_id,
            model,
            key_sha,
            handle_name.clone(),
            DEFAULT_GEMINI_CACHE_TTL_SECS,
        );
        Some(handle_name)
    }

    fn build_candidate_order<'a>(
        &self,
        credentials: &'a [ByokCredential],
        preferred: Option<&str>,
    ) -> Vec<&'a ByokCredential> {
        let pref_canon = preferred.map(canonical_provider_id);
        let mut ordered: Vec<&ByokCredential> = Vec::with_capacity(credentials.len());
        // Enforce AccountSwitchPolicy::ManualOnly: at most ONE active account per canonical provider
        // is ever tried per execution (0% automatic same-provider account rotation on 429).
        let mut seen_providers = std::collections::HashSet::<String>::new();

        let is_decision_only_cred = |raw: &str| {
            let low = raw.trim().to_ascii_lowercase();
            matches!(
                low.as_str(),
                "gemini_decision_1"
                    | "gemini-decision-1"
                    | "typesafe"
                    | "typesafe_jev"
                    | "typesafe-jev"
            )
        };
        if let Some(ref p) = pref_canon {
            for cred in credentials {
                if is_decision_only_cred(&cred.provider_id) {
                    continue;
                }
                let cid = canonical_provider_id(&cred.provider_id);
                if cid == *p && seen_providers.insert(cid) {
                    ordered.push(cred);
                }
            }
            if !self.allow_cross_provider_failover {
                return ordered;
            }
        }
        for canonical in CANONICAL_BYOK_PROVIDERS {
            if *canonical == "typesafe" {
                continue;
            }
            for cred in credentials {
                if is_decision_only_cred(&cred.provider_id) {
                    continue;
                }
                let cid = canonical_provider_id(&cred.provider_id);
                if cid == *canonical && seen_providers.insert(cid) {
                    ordered.push(cred);
                }
            }
        }
        for cred in credentials {
            if is_decision_only_cred(&cred.provider_id) {
                continue;
            }
            let cid = canonical_provider_id(&cred.provider_id);
            if seen_providers.insert(cid) {
                ordered.push(cred);
            }
        }
        ordered
    }

    /// Routes a prompt across configured BYOK providers for `tenant_id` with DNS-pinned SSRF protection,
    /// tenant-scoped 429 `Retry-After` cooldown latching, bounded 4 MiB response reads, and auto-failover.
    pub async fn execute_with_failover(
        &self,
        tenant_id: &str,
        prompt: &str,
        preferred_provider: Option<&str>,
        model_override: Option<&str>,
        credentials: &[ByokCredential],
        timeout_ms: u64,
    ) -> Result<ByokExecutionResult, BotFleetError> {
        self.execute_with_failover_and_cache(
            tenant_id,
            prompt,
            preferred_provider,
            model_override,
            credentials,
            timeout_ms,
            None,
        )
        .await
    }

    fn build_request_builder(
        client: &reqwest::Client,
        provider: &str,
        endpoint: &str,
        cred: &ByokCredential,
    ) -> reqwest::RequestBuilder {
        match provider {
            "gemini" => client
                .post(endpoint)
                .header("x-goog-api-key", cred.api_key.as_str()),
            "claude" => client
                .post(endpoint)
                .header("x-api-key", cred.api_key.as_str())
                .header("anthropic-version", "2023-06-01"),
            _ => {
                let mut b = client.post(endpoint);
                if !cred.api_key.trim().is_empty() {
                    b = b.bearer_auth(cred.api_key.as_str());
                }
                b
            }
        }
    }

    /// Routes a prompt with wire-native provider prompt caching (`Story 08.7 AC-03 & AC-05`),
    /// Zero-PII cache token telemetry, and automatic graceful fallback to uncached requests
    /// when a custom endpoint returns HTTP `400`/`501` for unsupported cache parameters.
    #[allow(clippy::too_many_arguments)]
    pub async fn execute_with_failover_and_cache(
        &self,
        tenant_id: &str,
        prompt: &str,
        preferred_provider: Option<&str>,
        model_override: Option<&str>,
        credentials: &[ByokCredential],
        timeout_ms: u64,
        cache_hints: Option<&PromptCacheHints>,
    ) -> Result<ByokExecutionResult, BotFleetError> {
        self.execute_with_failover_and_options(
            tenant_id,
            prompt,
            preferred_provider,
            model_override,
            credentials,
            timeout_ms,
            cache_hints,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn execute_with_failover_and_options(
        &self,
        tenant_id: &str,
        prompt: &str,
        preferred_provider: Option<&str>,
        model_override: Option<&str>,
        credentials: &[ByokCredential],
        timeout_ms: u64,
        cache_hints: Option<&PromptCacheHints>,
        reasoning_effort: Option<&str>,
    ) -> Result<ByokExecutionResult, BotFleetError> {
        self.execute_with_failover_and_context(
            tenant_id,
            prompt,
            preferred_provider,
            model_override,
            credentials,
            timeout_ms,
            cache_hints,
            reasoning_effort,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn execute_with_failover_and_context(
        &self,
        tenant_id: &str,
        prompt: &str,
        preferred_provider: Option<&str>,
        model_override: Option<&str>,
        credentials: &[ByokCredential],
        timeout_ms: u64,
        cache_hints: Option<&PromptCacheHints>,
        reasoning_effort: Option<&str>,
        wire_ctx: Option<&ByokWireContext>,
    ) -> Result<ByokExecutionResult, BotFleetError> {
        if credentials.is_empty() {
            return Err(BotFleetError::NoConfiguredProvider(
                "No BYOK provider credentials configured in VaultStore".into(),
            ));
        }

        let all_secrets: Vec<Zeroizing<String>> =
            credentials.iter().map(|c| c.api_key.clone()).collect();
        let candidates = self.build_candidate_order(credentials, preferred_provider);
        let timeout = Duration::from_millis(timeout_ms.clamp(500, 300_000));

        let start = Instant::now();
        let mut cooldown_applied = false;
        let mut failover_providers = Vec::new();
        let mut last_err = String::from("All configured BYOK providers unavailable");

        for cred in candidates {
            let provider = canonical_provider_id(&cred.provider_id);
            if let Some(rem) = self.cooldowns.remaining_cooldown_secs(tenant_id, &provider) {
                cooldown_applied = true;
                failover_providers.push(provider.clone());
                last_err = format!("Provider '{provider}' in HTTP 429 cooldown ({rem}s remaining)");
                continue;
            }

            let raw_requested_model = model_override
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    cred.model_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                });
            let model =
                normalize_upstream_model_id(&provider, raw_requested_model, &self.model_registry);

            let endpoint = match resolve_provider_endpoint_url(cred, &model) {
                Ok(url) => url,
                Err(e) => {
                    last_err = redact_secrets_from_text(&e.to_string(), &all_secrets);
                    failover_providers.push(provider);
                    continue;
                }
            };

            let (pinned_host, pinned_addr) = match resolve_and_pin_provider_endpoint(
                &endpoint,
                &provider,
                self.allow_loopback_test_endpoints,
            )
            .await
            {
                Ok(pair) => pair,
                Err(e) => {
                    last_err = redact_secrets_from_text(&e.to_string(), &all_secrets);
                    failover_providers.push(provider);
                    continue;
                }
            };

            let client = match reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .resolve(&pinned_host, pinned_addr)
                .timeout(timeout)
                .build()
            {
                Ok(c) => c,
                Err(e) => {
                    last_err = redact_secrets_from_text(
                        &format!("HTTP client init failed: {e}"),
                        &all_secrets,
                    );
                    failover_providers.push(provider);
                    continue;
                }
            };

            let initial_strategy = if cache_hints.is_some() {
                resolve_cache_strategy(&self.model_registry, &provider, &model)
            } else {
                CacheStrategy::None
            };

            let mut active_strategy = initial_strategy;
            let mut active_effort = reasoning_effort.map(str::to_string);
            let mut fallback_uncached = false;
            let mut fallback_no_effort = false;
            let mut effective_hints = cache_hints.cloned();
            let mut effective_ctx = wire_ctx.cloned();
            let gem_prefix_key = wire_ctx
                .and_then(|c| c.zone1_prefix_sha256.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let should_create_explicit_gemini = provider == "gemini"
                && active_strategy == CacheStrategy::GeminiCachedContent
                && wire_ctx.map_or(true, |c| {
                    !c.prefer_gemini_implicit_default || c.estimated_zone1_tokens >= 32_768
                });
            if should_create_explicit_gemini {
                if let Some(ref mut hints) = effective_hints {
                    match self
                        .resolve_or_create_gemini_cached_content(
                            tenant_id,
                            cred,
                            &model,
                            hints,
                            gem_prefix_key,
                            timeout.min(std::time::Duration::from_secs(15)),
                        )
                        .await
                    {
                        Some(handle_name) => {
                            hints.cached_content_name = Some(handle_name);
                            if let Some(ref mut ctx) = effective_ctx {
                                ctx.prefer_gemini_implicit_default = false;
                            }
                        }
                        None => {
                            active_strategy = CacheStrategy::None;
                            fallback_uncached = true;
                        }
                    }
                }
            }

            loop {
                let payload = build_provider_wire_payload_with_context(
                    &provider,
                    &model,
                    prompt,
                    active_strategy,
                    effective_hints.as_ref(),
                    active_effort.as_deref(),
                    effective_ctx.as_ref(),
                );
                let req_builder = Self::build_request_builder(&client, &provider, &endpoint, cred);

                match req_builder.json(&payload).send().await {
                    Ok(resp) => {
                        let code = resp.status().as_u16();
                        let retry_after = parse_retry_after_secs(resp.headers());
                        let body_text = match read_bounded_response_text(resp).await {
                            Ok(t) => t,
                            Err(e) => {
                                last_err = redact_secrets_from_text(&e.to_string(), &all_secrets);
                                failover_providers.push(provider.clone());
                                break;
                            }
                        };

                        if (200..300).contains(&code) {
                            self.cooldowns.clear(tenant_id, &provider);
                            let parsed = serde_json::from_str::<Value>(&body_text).ok();
                            let cache_telemetry = extract_cache_telemetry_from_provider_json(
                                &provider,
                                parsed.as_ref(),
                                active_strategy,
                                fallback_uncached,
                            );
                            let native_tool_calls = parsed
                                .as_ref()
                                .map(|v| extract_native_tool_calls_from_provider_json(&provider, v))
                                .unwrap_or_default();
                            let provider_opaque_blocks = parsed
                                .as_ref()
                                .map(|v| extract_provider_opaque_blocks_from_json(&provider, v))
                                .unwrap_or_default();
                            let content = parsed
                                .as_ref()
                                .and_then(|v| extract_text_from_provider_json(&provider, v))
                                .unwrap_or_else(|| {
                                    if native_tool_calls.is_empty() {
                                        body_text
                                    } else {
                                        String::new()
                                    }
                                });
                            let safe_content = redact_secrets_from_text(&content, &all_secrets);
                            return Ok(ByokExecutionResult {
                                provider_id: provider,
                                model_id: model,
                                raw_content: safe_content,
                                cooldown_applied,
                                failover_providers,
                                duration_ms: start.elapsed().as_millis() as u64,
                                http_status: code,
                                cache_telemetry,
                                native_tool_calls,
                                provider_opaque_blocks,
                            });
                        }

                        // Graceful fallback if upstream rejects reasoning/thinking effort parameter (HTTP 400)
                        if code == 400 && active_effort.is_some() && !fallback_no_effort {
                            active_effort = None;
                            fallback_no_effort = true;
                            continue;
                        }

                        if code == 400
                            && effective_ctx
                                .as_ref()
                                .is_some_and(|c| c.enable_extended_ttl)
                        {
                            if let Some(ref mut ctx) = effective_ctx {
                                ctx.enable_extended_ttl = false;
                                continue;
                            }
                        }

                        // AC-05 graceful fallback: retry uncached once when custom endpoint rejects cache params (400/501)
                        // or when a Gemini cachedContents handle expired upstream (404).
                        let is_cache_rejection = code == 400
                            || code == 501
                            || (code == 404
                                && active_strategy == CacheStrategy::GeminiCachedContent);
                        if is_cache_rejection
                            && active_strategy != CacheStrategy::None
                            && !fallback_uncached
                        {
                            if active_strategy == CacheStrategy::GeminiCachedContent {
                                let key_sha = gem_prefix_key
                                    .or_else(|| {
                                        effective_hints.as_ref().map(|h| h.catalog_sha256.as_str())
                                    })
                                    .unwrap_or("");
                                if let Some(ref hints) = effective_hints {
                                    self.gemini_cache_registry.invalidate_key(
                                        tenant_id,
                                        &hints.project_id,
                                        &model,
                                        key_sha,
                                    );
                                }
                            }
                            active_strategy = CacheStrategy::None;
                            fallback_uncached = true;
                            continue;
                        }

                        if code == 429 {
                            let applied_secs = self.cooldowns.record_rate_limit(
                                tenant_id,
                                &provider,
                                retry_after,
                                Some("HTTP 429 rate limited".to_string()),
                            );
                            cooldown_applied = true;
                            failover_providers.push(provider.clone());
                            last_err = format!(
                                "Provider '{provider}' rate-limited (HTTP 429, Retry-After={applied_secs}s)"
                            );
                            break;
                        }

                        let safe_snippet = redact_secrets_from_text(
                            &body_text.chars().take(180).collect::<String>(),
                            &all_secrets,
                        );
                        failover_providers.push(provider.clone());
                        last_err = format!(
                            "Provider '{provider}' returned HTTP {code} for model '{model}': {safe_snippet}"
                        );
                        break;
                    }
                    Err(err) => {
                        let safe_err = redact_secrets_from_text(&err.to_string(), &all_secrets);
                        failover_providers.push(provider.clone());
                        last_err = format!("Provider '{provider}' request failed: {safe_err}");
                        break;
                    }
                }
            }
        }

        let min_retry = self
            .cooldowns
            .min_remaining_cooldown_secs(tenant_id, &failover_providers);
        Err(BotFleetError::RateLimitedOrUnavailable {
            message: redact_secrets_from_text(&last_err, &all_secrets),
            cooldown_applied,
            failover_providers,
            retry_after_secs: min_retry,
        })
    }
}

#[cfg(test)]
mod prompt_cache_wire_tests {
    use super::*;
    use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
    use std::sync::Mutex;

    #[derive(Clone, Default)]
    struct MockServerState {
        captured_payloads: Arc<Mutex<Vec<Value>>>,
        reject_cached_with_status: Option<StatusCode>,
    }

    async fn spawn_mock_endpoint(
        path: &str,
        state: MockServerState,
        response_fn: fn(&Value) -> Value,
    ) -> (String, MockServerState) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback mock");
        let addr = listener.local_addr().unwrap();
        let st_clone = state.clone();
        let app = Router::new()
            .route(
                path,
                post(
                    move |State(st): State<MockServerState>, Json(body): Json<Value>| async move {
                        st.captured_payloads.lock().unwrap().push(body.clone());
                        let has_cache_field = body.get("prompt_cache_key").is_some()
                            || body.get("cachedContent").is_some()
                            || body.get("system").and_then(Value::as_array).is_some();
                        if has_cache_field {
                            if let Some(code) = st.reject_cached_with_status {
                                return (
                                    code,
                                    Json(json!({ "error": "prompt caching unsupported" })),
                                );
                            }
                        }
                        (StatusCode::OK, Json(response_fn(&body)))
                    },
                ),
            )
            .with_state(st_clone);
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://127.0.0.1:{}{}", addr.port(), path), state)
    }

    #[tokio::test]
    async fn emits_wire_native_cache_payloads_for_anthropic_gemini_openai_and_handles_fallback() {
        let hints = PromptCacheHints {
            project_id: "proj-087".into(),
            catalog_sha256: "abcdef0123456789fedcba9876543210abcdef0123456789fedcba9876543210"
                .into(),
            zone1_static_prefix: Some("STATIC_ZONE1_PREFIX".into()),
            cached_content_name: Some("cachedContents/cc-087".into()),
            history_breakpoint_block: Some("HISTORY_BREAKPOINT".into()),
        };
        let router = ByokGatewayRouter::with_loopback_test_endpoints(CooldownTracker::new());

        // 1. Anthropic 2-breakpoint ephemeral cache_control + cache_read_input_tokens telemetry
        let (claude_url, claude_state) =
            spawn_mock_endpoint("/v1/messages", MockServerState::default(), |_| {
                json!({
                    "content": [{ "type": "text", "text": "claude-ok" }],
                    "usage": { "cache_read_input_tokens": 1240, "cache_creation_input_tokens": 310 }
                })
            })
            .await;
        let claude_res = router
            .execute_with_failover_and_cache(
                "tenant-a",
                "dynamic turn",
                Some("claude"),
                None,
                &[ByokCredential {
                    provider_id: "claude".into(),
                    api_key: Zeroizing::new("sk-ant-test".into()),
                    endpoint_url: Some(claude_url),
                    model_id: None,
                }],
                5000,
                Some(&hints),
            )
            .await
            .expect("claude cached call");
        assert_eq!(claude_res.raw_content, "claude-ok");
        assert_eq!(claude_res.cache_telemetry.cache_read_tokens, 1240);
        assert_eq!(claude_res.cache_telemetry.cache_creation_tokens, 310);
        assert!(!claude_res.cache_telemetry.fallback_uncached);
        let claude_req = claude_state.captured_payloads.lock().unwrap()[0].clone();
        assert_eq!(
            claude_req["system"][0]["cache_control"]["type"],
            json!("ephemeral")
        );
        assert_eq!(
            claude_req["messages"][0]["content"][0]["cache_control"]["type"],
            json!("ephemeral")
        );

        // 2. Gemini cachedContent handle + systemInstruction separation
        let (gem_url, gem_state) = spawn_mock_endpoint(
            "/models/gemini-2.5-pro:generateContent",
            MockServerState::default(),
            |_| {
                json!({
                    "candidates": [{ "content": { "parts": [{ "text": "gemini-ok" }] } }],
                    "usageMetadata": { "cachedContentTokenCount": 980 }
                })
            },
        )
        .await;
        let gem_res = router
            .execute_with_failover_and_cache(
                "tenant-a",
                "dynamic turn",
                Some("gemini"),
                None,
                &[ByokCredential {
                    provider_id: "gemini".into(),
                    api_key: Zeroizing::new("gem-test".into()),
                    endpoint_url: Some(gem_url),
                    model_id: None,
                }],
                5000,
                Some(&hints),
            )
            .await
            .expect("gemini cached call");
        assert_eq!(gem_res.cache_telemetry.cache_read_tokens, 980);
        let gem_req = gem_state.captured_payloads.lock().unwrap()[0].clone();
        assert_eq!(gem_req["cachedContent"], json!("cachedContents/cc-087"));
        assert!(
            gem_req.get("systemInstruction").is_none(),
            "Gemini wire payload MUST omit systemInstruction when cachedContent is set to avoid HTTP 400"
        );

        // Verify Gemini uncached payload DOES include systemInstruction and create payload builder works
        let gem_uncached = build_provider_wire_payload(
            "gemini",
            "gemini-2.5-pro",
            "dynamic turn",
            CacheStrategy::None,
            Some(&hints),
        );
        assert!(gem_uncached.get("cachedContent").is_none());
        assert_eq!(
            gem_uncached["systemInstruction"]["parts"][0]["text"],
            json!("STATIC_ZONE1_PREFIX")
        );
        let create_payload =
            build_gemini_cached_content_create_payload(&GeminiCachedContentCreateRequest {
                model: "gemini-2.5-pro".into(),
                display_name: "cw-proj-087".into(),
                system_instruction: "STATIC_ZONE1_PREFIX".into(),
                ttl_secs: DEFAULT_GEMINI_CACHE_TTL_SECS,
            });
        assert_eq!(create_payload["model"], json!("models/gemini-2.5-pro"));
        assert_eq!(create_payload["ttl"], json!("3600s"));
        assert_eq!(
            create_payload["systemInstruction"]["parts"][0]["text"],
            json!("STATIC_ZONE1_PREFIX")
        );

        // 3. OpenAI prompt_cache_key + 400 fallback to uncached succeeds seamlessly
        let (oai_url, oai_state) = spawn_mock_endpoint(
            "/chat/completions",
            MockServerState {
                captured_payloads: Arc::new(Mutex::new(Vec::new())),
                reject_cached_with_status: Some(StatusCode::BAD_REQUEST),
            },
            |_| {
                json!({
                    "choices": [{ "message": { "content": "openai-fallback-ok" } }],
                    "usage": { "prompt_tokens_details": { "cached_tokens": 0 } }
                })
            },
        )
        .await;
        let oai_res = router
            .execute_with_failover_and_cache(
                "tenant-a",
                "dynamic turn",
                Some("openai"),
                None,
                &[ByokCredential {
                    provider_id: "openai".into(),
                    api_key: Zeroizing::new("sk-oai-test".into()),
                    endpoint_url: Some(oai_url),
                    model_id: None,
                }],
                5000,
                Some(&hints),
            )
            .await
            .expect("openai fallback succeeds");
        assert_eq!(oai_res.raw_content, "openai-fallback-ok");
        assert!(oai_res.cache_telemetry.fallback_uncached);
        let reqs = oai_state.captured_payloads.lock().unwrap();
        assert_eq!(reqs.len(), 2);
        assert_eq!(
            reqs[0]["prompt_cache_key"],
            json!("cw:proj-087:abcdef0123456789")
        );
        assert!(reqs[1].get("prompt_cache_key").is_none());
    }

    #[tokio::test]
    async fn gemini_cached_contents_lifecycle_creates_once_reuses_on_turn2_and_falls_back_on_error()
    {
        #[derive(Clone, Default)]
        struct GeminiLifecycleState {
            create_payloads: Arc<Mutex<Vec<Value>>>,
            generate_payloads: Arc<Mutex<Vec<Value>>>,
            fail_create: bool,
        }

        async fn spawn_gemini_mock(state: GeminiLifecycleState) -> (String, GeminiLifecycleState) {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind gemini lifecycle mock");
            let addr = listener.local_addr().unwrap();
            let app = Router::new()
                .route(
                    "/v1beta/cachedContents",
                    post(
                        |State(st): State<GeminiLifecycleState>, Json(body): Json<Value>| async move {
                            st.create_payloads.lock().unwrap().push(body);
                            if st.fail_create {
                                return (
                                    StatusCode::NOT_IMPLEMENTED,
                                    Json(json!({ "error": "cachedContents unsupported" })),
                                );
                            }
                            let seq = st.create_payloads.lock().unwrap().len();
                            (
                                StatusCode::OK,
                                Json(json!({ "name": format!("cachedContents/live-handle-{seq}") })),
                            )
                        },
                    ),
                )
                .route(
                    "/v1beta/models/gemini-2.5-pro:generateContent",
                    post(
                        |State(st): State<GeminiLifecycleState>, Json(body): Json<Value>| async move {
                            st.generate_payloads.lock().unwrap().push(body.clone());
                            let cached_tokens = if body.get("cachedContent").is_some() {
                                1500
                            } else {
                                0
                            };
                            (
                                StatusCode::OK,
                                Json(json!({
                                    "candidates": [{ "content": { "parts": [{ "text": "gemini-live-ok" }] } }],
                                    "usageMetadata": { "cachedContentTokenCount": cached_tokens }
                                })),
                            )
                        },
                    ),
                )
                .with_state(state.clone());
            tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            (
                format!(
                    "http://127.0.0.1:{}/v1beta/models/gemini-2.5-pro:generateContent",
                    addr.port()
                ),
                state,
            )
        }

        let (gem_url, gem_state) = spawn_gemini_mock(GeminiLifecycleState::default()).await;
        let router = ByokGatewayRouter::with_loopback_test_endpoints(CooldownTracker::new());
        let cred = ByokCredential {
            provider_id: "gemini".into(),
            api_key: Zeroizing::new("gem-lifecycle-key".into()),
            endpoint_url: Some(gem_url),
            model_id: Some("gemini-2.5-pro".into()),
        };
        let hints = PromptCacheHints {
            project_id: "proj-gem-live".into(),
            catalog_sha256: "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"
                .into(),
            zone1_static_prefix: Some("ZONE1_STATIC_PREFIX_BODY".into()),
            cached_content_name: None,
            history_breakpoint_block: Some("[CONVERSATION_HISTORY]\n[user]: hi".into()),
        };

        // Turn 1: cached_content_name is None -> POST /v1beta/cachedContents creates handle once
        let t1 = router
            .execute_with_failover_and_cache(
                "tenant-gem",
                "turn 1 dynamic",
                Some("gemini"),
                None,
                std::slice::from_ref(&cred),
                5000,
                Some(&hints),
            )
            .await
            .expect("turn 1 succeeds");
        assert_eq!(t1.cache_telemetry.cache_read_tokens, 1500);
        assert!(!t1.cache_telemetry.fallback_uncached);
        assert_eq!(gem_state.create_payloads.lock().unwrap().len(), 1);
        let gen1 = gem_state.generate_payloads.lock().unwrap()[0].clone();
        assert_eq!(gen1["cachedContent"], json!("cachedContents/live-handle-1"));
        assert!(gen1.get("systemInstruction").is_none());
        assert!(gen1["contents"][0]["parts"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("[CONVERSATION_HISTORY]"));

        // Turn 2: same (tenant, project, model, catalog_sha256) reuses cached handle without another POST /cachedContents
        let t2 = router
            .execute_with_failover_and_cache(
                "tenant-gem",
                "turn 2 dynamic",
                Some("gemini"),
                None,
                std::slice::from_ref(&cred),
                5000,
                Some(&hints),
            )
            .await
            .expect("turn 2 succeeds");
        assert_eq!(t2.cache_telemetry.cache_read_tokens, 1500);
        assert_eq!(
            gem_state.create_payloads.lock().unwrap().len(),
            1,
            "Turn 2 MUST reuse Gemini cachedContents handle from registry"
        );
        let gen2 = gem_state.generate_payloads.lock().unwrap()[1].clone();
        assert_eq!(gen2["cachedContent"], json!("cachedContents/live-handle-1"));

        // Invalidate tenant -> Turn 3 creates a fresh handle
        router
            .gemini_cache_registry()
            .invalidate_tenant("tenant-gem");
        let _t3 = router
            .execute_with_failover_and_cache(
                "tenant-gem",
                "turn 3 dynamic",
                Some("gemini"),
                None,
                std::slice::from_ref(&cred),
                5000,
                Some(&hints),
            )
            .await
            .expect("turn 3 after invalidation succeeds");
        assert_eq!(gem_state.create_payloads.lock().unwrap().len(), 2);
        let gen3 = gem_state.generate_payloads.lock().unwrap()[2].clone();
        assert_eq!(gen3["cachedContent"], json!("cachedContents/live-handle-2"));

        // Fallback test: when POST /cachedContents returns 501, degrade cleanly to uncached systemInstruction
        let (fb_url, fb_state) = spawn_gemini_mock(GeminiLifecycleState {
            fail_create: true,
            ..Default::default()
        })
        .await;
        let fb_cred = ByokCredential {
            provider_id: "gemini".into(),
            api_key: Zeroizing::new("gem-fallback-key".into()),
            endpoint_url: Some(fb_url),
            model_id: Some("gemini-2.5-pro".into()),
        };
        let fb_res = router
            .execute_with_failover_and_cache(
                "tenant-gem-fb",
                "turn fallback",
                Some("gemini"),
                None,
                &[fb_cred],
                5000,
                Some(&hints),
            )
            .await
            .expect("fallback call succeeds");
        assert!(fb_res.cache_telemetry.fallback_uncached);
        assert_eq!(fb_res.cache_telemetry.cache_strategy, "none");
        let gen_fb = fb_state.generate_payloads.lock().unwrap()[0].clone();
        assert!(gen_fb.get("cachedContent").is_none());
        assert_eq!(
            gen_fb["systemInstruction"]["parts"][0]["text"],
            json!("ZONE1_STATIC_PREFIX_BODY")
        );
    }

    #[test]
    fn dogfood_v8_p0_a1_byos_gemini4_neon_alias_normalizes_for_rest_api() {
        let resolved = normalize_upstream_model_id("gemini", Some("gemini:gemini-4-neon"), &[]);
        assert_ne!(resolved, "gemini-4-neon");
        assert!(!resolved.is_empty());
    }

    #[test]
    fn cooldown_tracker_hydrate_roundtrip_preserves_remaining_without_inflating_429_count() {
        let tracker_a = CooldownTracker::new();
        tracker_a.record_rate_limit("t-persist", "openai", Some(45), Some("429".into()));
        let mut records = tracker_a.export_live_records();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].consecutive_429s, 1);

        // Add an expired record that must be ignored during hydration.
        records.push(PersistedCooldownRecord {
            tenant_id: "t-persist".to_string(),
            provider_id: "claude".to_string(),
            until_epoch_ms: Utc::now().timestamp_millis() - 5_000,
            consecutive_429s: 3,
            last_error: Some("stale".into()),
        });

        let tracker_b = CooldownTracker::new();
        let applied = tracker_b.hydrate_from_records(&records);
        assert_eq!(applied, 1);
        // Repeated hydration of the same DB snapshot must not inflate consecutive_429s.
        assert_eq!(tracker_b.hydrate_from_records(&records), 0);
        let snap = tracker_b.snapshot("t-persist", &["openai".into(), "claude".into()]);
        let openai = snap.iter().find(|s| s.provider_id == "openai").unwrap();
        assert!(openai.in_cooldown);
        assert_eq!(openai.consecutive_429s, 1);
        let claude = snap.iter().find(|s| s.provider_id == "claude").unwrap();
        assert!(!claude.in_cooldown);
    }

    #[test]
    fn story_18_1_extracts_real_provider_usage_and_emits_multiturn_vision_wire_payloads() {
        let claude_usage = extract_cache_telemetry_from_provider_json(
            "claude",
            Some(&json!({
                "usage": {
                    "input_tokens": 250,
                    "output_tokens": 120,
                    "cache_read_input_tokens": 1800,
                    "cache_creation_input_tokens": 400
                }
            })),
            CacheStrategy::AnthropicEphemeral,
            false,
        );
        assert_eq!(claude_usage.input_tokens, 2450);
        assert_eq!(claude_usage.output_tokens, 120);
        assert_eq!(claude_usage.cache_read_tokens, 1800);
        assert_eq!(claude_usage.telemetry_source, "provider_actual");

        let openai_usage = extract_cache_telemetry_from_provider_json(
            "openai",
            Some(&json!({
                "usage": {
                    "prompt_tokens": 2100,
                    "completion_tokens": 150,
                    "prompt_tokens_details": { "cached_tokens": 1536 }
                }
            })),
            CacheStrategy::OpenaiCacheKey,
            false,
        );
        assert_eq!(openai_usage.input_tokens, 2100);
        assert_eq!(openai_usage.output_tokens, 150);
        assert_eq!(openai_usage.cache_read_tokens, 1536);

        let gem_usage = extract_cache_telemetry_from_provider_json(
            "gemini",
            Some(&json!({
                "usageMetadata": {
                    "promptTokenCount": 3200,
                    "candidatesTokenCount": 240,
                    "cachedContentTokenCount": 2048
                }
            })),
            CacheStrategy::GeminiCachedContent,
            false,
        );
        assert_eq!(gem_usage.input_tokens, 3200);
        assert_eq!(gem_usage.output_tokens, 240);
        assert_eq!(gem_usage.cache_read_tokens, 2048);

        let hints = PromptCacheHints {
            project_id: "proj-18".into(),
            catalog_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                .into(),
            zone1_static_prefix: Some("STATIC_PREFIX".into()),
            cached_content_name: None,
            history_breakpoint_block: None,
        };
        let ctx = ByokWireContext {
            session_id: Some("sess-18".into()),
            zone1_prefix_sha256: Some(
                "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb".into(),
            ),
            multi_turn_messages: vec![
                WireTurnMessage {
                    role: "user".into(),
                    content: "Turn 1 prompt".into(),
                    ..Default::default()
                },
                WireTurnMessage {
                    role: "assistant".into(),
                    content: "Turn 1 reply".into(),
                    ..Default::default()
                },
            ],
            media_parts: vec![VisionMediaPart {
                mime_type: "image/png".into(),
                base64_data: "iVBORw0KGgo=".into(),
                filename: "ref.png".into(),
            }],
            tools: vec![],
            active_multimodal_window_turns: None,
            estimated_zone1_tokens: 1500,
            prefer_gemini_implicit_default: true,
            enable_extended_ttl: true,
        };

        let claude_wire = build_provider_wire_payload_with_context(
            "claude",
            "claude-sonnet-4-5",
            "Turn 2 prompt",
            CacheStrategy::AnthropicEphemeral,
            Some(&hints),
            None,
            Some(&ctx),
        );
        assert_eq!(
            claude_wire["system"][0]["cache_control"]["ttl"],
            json!("1h")
        );
        assert_eq!(claude_wire["messages"].as_array().unwrap().len(), 3);
        assert_eq!(
            claude_wire["messages"][1]["content"][0]["cache_control"]["type"],
            json!("ephemeral")
        );
        assert_eq!(
            claude_wire["messages"][2]["content"][1]["type"],
            json!("image")
        );

        let oai_wire = build_provider_wire_payload_with_context(
            "openai",
            "gpt-5",
            "Turn 2 prompt",
            CacheStrategy::OpenaiCacheKey,
            Some(&hints),
            None,
            Some(&ctx),
        );
        assert_eq!(oai_wire["prompt_cache_retention"], json!("24h"));
        assert!(oai_wire["prompt_cache_key"]
            .as_str()
            .unwrap()
            .contains("sess-18:bbbbbbbbbbbbbbbb"));
        assert_eq!(
            oai_wire["messages"][3]["content"][1]["type"],
            json!("image_url")
        );

        let gem_wire = build_provider_wire_payload_with_context(
            "gemini",
            "gemini-2.5-pro",
            "Turn 2 prompt",
            CacheStrategy::GeminiCachedContent,
            Some(&hints),
            None,
            Some(&ctx),
        );
        assert!(gem_wire.get("cachedContent").is_none());
        assert!(gem_wire.get("systemInstruction").is_some());
        assert_eq!(
            gem_wire["contents"][2]["parts"][1]["inlineData"]["mimeType"],
            json!("image/png")
        );

        let reg = GeminiCacheHandleRegistry::new();
        reg.insert(
            "tenant-1",
            "proj-a",
            "gemini-2.5-pro",
            "sha-a",
            "cachedContents/a".into(),
            3600,
        );
        reg.insert(
            "tenant-1",
            "proj-b",
            "gemini-2.5-pro",
            "sha-b",
            "cachedContents/b".into(),
            3600,
        );
        reg.invalidate_key("tenant-1", "proj-a", "gemini-2.5-pro", "sha-a");
        assert!(reg
            .get_live("tenant-1", "proj-a", "gemini-2.5-pro", "sha-a")
            .is_none());
        assert!(reg
            .get_live("tenant-1", "proj-b", "gemini-2.5-pro", "sha-b")
            .is_some());
    }
}

#[cfg(test)]
mod story_18_2_switch_adapter_tests {
    use super::*;

    #[test]
    fn normalize_openai_tool_call_id_produces_deterministic_27_char_base62() {
        let a = normalize_openai_tool_call_id("toolu_01ABCDEF987654321");
        let b = normalize_openai_tool_call_id("toolu_01ABCDEF987654321");
        let c = normalize_openai_tool_call_id("gem_fc_0_create_screen");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(a.starts_with("call_"));
        assert_eq!(a.len(), 32);
        assert!(a[5..].bytes().all(|ch| ch.is_ascii_alphanumeric()));

        let already = "call_AbCdEf0123456789GhIjKlMnOpQ";
        assert_eq!(normalize_openai_tool_call_id(already), already);
    }

    #[test]
    fn serializes_native_tools_and_parses_native_tool_calls_across_all_providers() {
        let tool = WireToolDefinition {
            name: "upsert_screen".into(),
            description: "Creates or updates a screen artifact".into(),
            input_schema: json!({
                "$schema": "https://json-schema.org/draft/2020-12/schema",
                "type": "object",
                "additionalProperties": false,
                "properties": { "screenKey": { "type": "string" } },
                "required": ["screenKey"]
            }),
        };
        let ctx = ByokWireContext {
            tools: vec![tool],
            ..Default::default()
        };

        let claude_wire = build_provider_wire_payload_with_context(
            "claude",
            "claude-sonnet-4-5",
            "Build dashboard",
            CacheStrategy::AnthropicEphemeral,
            None,
            None,
            Some(&ctx),
        );
        assert_eq!(claude_wire["tools"][0]["name"], json!("upsert_screen"));
        assert!(claude_wire["tools"][0].get("input_schema").is_some());

        let oai_wire = build_provider_wire_payload_with_context(
            "openai",
            "gpt-5",
            "Build dashboard",
            CacheStrategy::OpenaiCacheKey,
            None,
            None,
            Some(&ctx),
        );
        assert_eq!(oai_wire["tools"][0]["type"], json!("function"));
        assert_eq!(
            oai_wire["tools"][0]["function"]["name"],
            json!("upsert_screen")
        );
        assert!(oai_wire["tools"][0]["function"].get("parameters").is_some());

        let gem_wire = build_provider_wire_payload_with_context(
            "gemini",
            "gemini-2.5-pro",
            "Build dashboard",
            CacheStrategy::None,
            None,
            None,
            Some(&ctx),
        );
        assert_eq!(
            gem_wire["tools"][0]["functionDeclarations"][0]["name"],
            json!("upsert_screen")
        );
        assert!(
            gem_wire["tools"][0]["functionDeclarations"][0]["parameters"]
                .get("$schema")
                .is_none()
        );
        assert!(
            gem_wire["tools"][0]["functionDeclarations"][0]["parameters"]
                .get("additionalProperties")
                .is_none()
        );

        let claude_calls = extract_native_tool_calls_from_provider_json(
            "claude",
            &json!({
                "content": [
                    { "type": "thinking", "thinking": "Plan screen", "signature": "sig-claude-1" },
                    { "type": "tool_use", "id": "toolu_01ABC", "name": "upsert_screen", "input": { "screenKey": "dash" } }
                ]
            }),
        );
        assert_eq!(claude_calls.len(), 1);
        assert_eq!(claude_calls[0].id, "toolu_01ABC");
        assert_eq!(claude_calls[0].name, "upsert_screen");

        let claude_opaque = extract_provider_opaque_blocks_from_json(
            "claude",
            &json!({
                "content": [
                    { "type": "thinking", "thinking": "Plan screen", "signature": "sig-claude-1" }
                ]
            }),
        );
        assert_eq!(claude_opaque.len(), 1);
        assert_eq!(claude_opaque[0]["signature"], json!("sig-claude-1"));

        let gem_calls = extract_native_tool_calls_from_provider_json(
            "gemini",
            &json!({
                "candidates": [{
                    "content": {
                        "parts": [{
                            "functionCall": { "name": "upsert_screen", "args": { "screenKey": "dash" } },
                            "thoughtSignature": "gem-sig-xyz"
                        }]
                    }
                }]
            }),
        );
        assert_eq!(gem_calls.len(), 1);
        assert_eq!(
            gem_calls[0].thought_signature.as_deref(),
            Some("gem-sig-xyz")
        );

        let oai_calls = extract_native_tool_calls_from_provider_json(
            "openai",
            &json!({
                "choices": [{
                    "message": {
                        "tool_calls": [{
                            "id": "call_123456789012345678901234567",
                            "type": "function",
                            "function": { "name": "upsert_screen", "arguments": "{\"screenKey\":\"dash\"}" }
                        }]
                    }
                }]
            }),
        );
        assert_eq!(oai_calls.len(), 1);
        assert_eq!(oai_calls[0].arguments["screenKey"], json!("dash"));
    }

    #[test]
    fn a_to_b_to_a_switch_back_retains_native_opaque_blocks_and_excludes_foreign_blocks() {
        let turns = vec![
            WireTurnMessage {
                role: "user".into(),
                content: "Design billing screen".into(),
                ..Default::default()
            },
            WireTurnMessage {
                role: "assistant".into(),
                content: "Drafted billing screen".into(),
                provider_id: Some("claude".into()),
                model_id: Some("claude-sonnet-4-5".into()),
                provider_opaque_blocks: vec![json!({
                    "type": "thinking",
                    "thinking": "Reasoning trace A",
                    "signature": "claude-sig-A"
                })],
                ..Default::default()
            },
            WireTurnMessage {
                role: "user".into(),
                content: "Add export button".into(),
                ..Default::default()
            },
            WireTurnMessage {
                role: "assistant".into(),
                content: "Added export button".into(),
                provider_id: Some("gemini".into()),
                model_id: Some("gemini-2.5-pro".into()),
                provider_opaque_blocks: vec![json!({
                    "thought": true,
                    "text": "Foreign Gemini thought B",
                    "thoughtSignature": "gemini-sig-B"
                })],
                ..Default::default()
            },
        ];

        let ctx = ByokWireContext {
            multi_turn_messages: turns,
            ..Default::default()
        };
        let payload = build_provider_wire_payload_with_context(
            "claude",
            "claude-sonnet-4-5",
            "Polish spacing",
            CacheStrategy::AnthropicEphemeral,
            None,
            None,
            Some(&ctx),
        );

        let wire_str = payload.to_string();
        assert!(
            wire_str.contains("claude-sig-A"),
            "A opaque block must survive switch-back"
        );
        assert!(
            !wire_str.contains("gemini-sig-B") && !wire_str.contains("Foreign Gemini thought B"),
            "foreign B opaque block must be excluded"
        );
        assert_eq!(
            payload["messages"][1]["content"][0]["signature"],
            json!("claude-sig-A")
        );
    }

    #[test]
    fn openai_pairing_normalizes_ids_and_collapses_orphans_while_gemini_collapses_unsigned_turns() {
        let turns = vec![
            WireTurnMessage {
                role: "user".into(),
                content: "Step 1".into(),
                ..Default::default()
            },
            WireTurnMessage {
                role: "assistant".into(),
                content: "".into(),
                provider_id: Some("claude".into()),
                tool_calls: vec![
                    WireToolCall {
                        id: "toolu_01PAIR".into(),
                        name: "list_screens".into(),
                        arguments: json!({}),
                        thought_signature: None,
                    },
                    WireToolCall {
                        id: "toolu_01ORPHAN".into(),
                        name: "stale_tool".into(),
                        arguments: json!({ "x": 1 }),
                        thought_signature: None,
                    },
                ],
                ..Default::default()
            },
            WireTurnMessage {
                role: "tool".into(),
                content: "{\"count\": 2}".into(),
                tool_call_id: Some("toolu_01PAIR".into()),
                tool_name: Some("list_screens".into()),
                ..Default::default()
            },
            WireTurnMessage {
                role: "tool".into(),
                content: "dangling orphan output".into(),
                tool_call_id: Some("toolu_missing_parent".into()),
                tool_name: Some("unknown".into()),
                ..Default::default()
            },
        ];

        let oai_ctx = ByokWireContext {
            multi_turn_messages: turns.clone(),
            ..Default::default()
        };
        let oai_payload = build_provider_wire_payload_with_context(
            "openai",
            "gpt-5",
            "Continue",
            CacheStrategy::None,
            None,
            None,
            Some(&oai_ctx),
        );
        let expected_id = normalize_openai_tool_call_id("toolu_01PAIR");
        let msgs = oai_payload["messages"].as_array().unwrap();
        assert_eq!(msgs[1]["tool_calls"].as_array().unwrap().len(), 1);
        assert_eq!(msgs[1]["tool_calls"][0]["id"], json!(expected_id));
        assert!(msgs[1]["content"].as_str().unwrap().contains("stale_tool"));
        assert_eq!(msgs[2]["role"], json!("tool"));
        assert_eq!(msgs[2]["tool_call_id"], json!(expected_id));
        assert_eq!(msgs[3]["role"], json!("user"));
        assert!(msgs[3]["content"]
            .as_str()
            .unwrap()
            .contains("dangling orphan output"));

        // Switching to Gemini 2.5 Pro must collapse foreign/unsigned tool calls into prose (0 HTTP 400).
        let gem_payload = build_provider_wire_payload_with_context(
            "gemini",
            "gemini-2.5-pro",
            "Continue",
            CacheStrategy::None,
            None,
            None,
            Some(&oai_ctx),
        );
        let gem_str = gem_payload.to_string();
        assert!(
            !gem_str.contains("\"functionCall\""),
            "unsigned foreign functionCall must collapse"
        );
        assert!(gem_str.contains("list_screens"));
        assert!(gem_str.contains("{\"count\": 2}") || gem_str.contains("\\\"count\\\""));
    }

    #[test]
    fn dehydrate_aged_vision_parts_strips_old_base64_and_preserves_cas_refs() {
        let mut turns = vec![
            WireTurnMessage {
                role: "user".into(),
                content: "Old turn with image".into(),
                cas_media_refs: vec!["cas://sha256/oldref001".into()],
                inline_media: vec![VisionMediaPart {
                    mime_type: "image/png".into(),
                    base64_data: "OLD_SECRET_BASE64_PAYLOAD".into(),
                    filename: "old.png".into(),
                }],
                ..Default::default()
            },
            WireTurnMessage {
                role: "assistant".into(),
                content: "Ack".into(),
                ..Default::default()
            },
            WireTurnMessage {
                role: "user".into(),
                content: "Recent turn with image".into(),
                cas_media_refs: vec!["cas://sha256/newref002".into()],
                inline_media: vec![VisionMediaPart {
                    mime_type: "image/png".into(),
                    base64_data: "NEW_ACTIVE_BASE64_PAYLOAD".into(),
                    filename: "new.png".into(),
                }],
                ..Default::default()
            },
        ];

        dehydrate_aged_vision_parts(&mut turns, 2);
        assert!(turns[0].inline_media.is_empty());
        assert_eq!(
            turns[0].cas_media_refs,
            vec!["cas://sha256/oldref001".to_string()]
        );
        assert!(turns[0].content.contains("cas://sha256/oldref001"));
        assert_eq!(turns[2].inline_media.len(), 1);
        assert_eq!(
            turns[2].inline_media[0].base64_data,
            "NEW_ACTIVE_BASE64_PAYLOAD"
        );
    }

    #[test]
    fn switch_adapter_merges_adjacent_user_turns_strips_unsafe_thinking_and_dedups_gemini_text() {
        let foreign_turns = vec![
            WireTurnMessage {
                role: "assistant".into(),
                content: "Inspecting layout".into(),
                provider_id: Some("openai".into()),
                tool_calls: vec![
                    WireToolCall {
                        id: "call_primary1234567890123456789".into(),
                        name: "cowok_screen_studio".into(),
                        arguments: json!({ "action": "get" }),
                        thought_signature: None,
                    },
                    WireToolCall {
                        id: "call_orphan12345678901234567890".into(),
                        name: "cowok_qc_audit".into(),
                        arguments: json!({}),
                        thought_signature: None,
                    },
                ],
                ..Default::default()
            },
            WireTurnMessage {
                role: "tool".into(),
                tool_call_id: Some("call_primary1234567890123456789".into()),
                tool_name: Some("cowok_screen_studio".into()),
                content: "{\"ok\":true}".into(),
                ..Default::default()
            },
            // Simulate unpaired orphan tool result arriving before final user prompt
            WireTurnMessage {
                role: "tool".into(),
                tool_call_id: Some("call_unmatched_other".into()),
                tool_name: Some("cowok_qc_audit".into()),
                content: "score=95".into(),
                ..Default::default()
            },
        ];

        // 1. Claude omits top-level `thinking` when switched assistant tool_use lacks Claude thinking blocks,
        //    merges consecutive user turns into a single user message, and attaches cache_control on tool bp_idx.
        let ctx_claude = ByokWireContext {
            multi_turn_messages: foreign_turns,
            ..Default::default()
        };
        let claude_wire = build_provider_wire_payload_with_context(
            "claude",
            "claude-sonnet-4-5",
            "Polish spacing",
            CacheStrategy::AnthropicEphemeral,
            None,
            Some("high"),
            Some(&ctx_claude),
        );
        assert!(claude_wire.get("thinking").is_none());
        let claude_msgs = claude_wire["messages"].as_array().expect("claude msgs");
        for pair in claude_msgs.windows(2) {
            assert_ne!(
                (pair[0]["role"].as_str(), pair[1]["role"].as_str()),
                (Some("user"), Some("user")),
                "must never emit consecutive user turns for Claude: {claude_wire}"
            );
        }
        assert_eq!(claude_msgs.last().unwrap()["role"], json!("user"));
        let last_blocks = claude_msgs.last().unwrap()["content"]
            .as_array()
            .expect("blocks");
        assert!(
            last_blocks.iter().any(|b| b.get("cache_control").is_some()),
            "expected cache_control breakpoint preserved on tool_result turn: {claude_wire}"
        );

        // 2. Gemini avoids duplicate visible text when opaque replay already holds visible signed text,
        //    and merges adjacent user parts after functionResponse.
        let gem_turns = vec![
            WireTurnMessage {
                role: "assistant".into(),
                content: "Gemini signed text".into(),
                provider_id: Some("gemini".into()),
                provider_opaque_blocks: vec![json!({
                    "text": "Gemini signed text",
                    "thoughtSignature": "sig-gem-vis-1"
                })],
                tool_calls: vec![WireToolCall {
                    id: "call_g1".into(),
                    name: "cowok_screen_studio".into(),
                    arguments: json!({}),
                    thought_signature: Some("sig-gem-fc-1".into()),
                }],
                ..Default::default()
            },
            WireTurnMessage {
                role: "tool".into(),
                tool_call_id: Some("call_g1".into()),
                tool_name: Some("cowok_screen_studio".into()),
                content: "ok".into(),
                ..Default::default()
            },
        ];
        let ctx_gem = ByokWireContext {
            multi_turn_messages: gem_turns,
            ..Default::default()
        };
        let gem_wire = build_provider_wire_payload_with_context(
            "gemini",
            "gemini-2.5-pro",
            "Continue",
            CacheStrategy::None,
            None,
            None,
            Some(&ctx_gem),
        );
        let gem_contents = gem_wire["contents"].as_array().expect("contents");
        let model_parts = gem_contents[0]["parts"].as_array().expect("model parts");
        let vis_count = model_parts
            .iter()
            .filter(|p| p.get("text").and_then(Value::as_str) == Some("Gemini signed text"))
            .count();
        assert_eq!(vis_count, 1, "must not duplicate visible signed text part");
        for pair in gem_contents.windows(2) {
            assert_ne!(
                (pair[0]["role"].as_str(), pair[1]["role"].as_str()),
                (Some("user"), Some("user")),
                "must never emit consecutive user turns for Gemini: {gem_wire}"
            );
        }
    }
}
