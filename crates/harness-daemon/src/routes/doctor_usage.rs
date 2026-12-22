// @story 04.3, 04.5
// @implements Clean-Room EV-001 & EV-002 (Local CLI Identity, Model Catalog & Honest 5h/Weekly Quota Telemetry)
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime};

use axum::extract::{Extension, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::daemon_auth::FlowPrincipal;
use crate::routes::bot_fleet::load_tenant_byok_credentials;
use crate::routes::byos_quota_collector::{
    extract_agy_token_email_at, get_agy_quota_cached_or_trigger, AgyQuotaCollectionResult,
    QuotaGroupBucketDto,
};
use crate::routes::byos_setup::check_passive_auth_in_home;
use crate::routes::doctor_vault::{
    probe_provider_and_discover_models, resolve_cli_binary_path_pub, CliDoctorToolDto,
    SUPPORTED_CLI_DEFINITIONS_PUB,
};
use crate::routes::models_registry::{
    load_tenant_model_registry, upsert_discovered_models_for_tenant,
};
use crate::routes::DaemonAppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorModelOptionDto {
    pub id: String,
    pub label: String,
    pub provider_id: String,
    pub recommended: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub supported_efforts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowDto {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resets_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resets_at_epoch_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_minutes: Option<i64>,
    pub reset_passed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderUsageDto {
    pub id: String,
    pub name: String,
    pub provider_group: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub checked_at: String,
    pub checked_at_epoch_ms: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub five_hour: Option<QuotaWindowDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weekly: Option<QuotaWindowDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compliance_lane: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compliance_note: Option<String>,
    #[serde(default)]
    pub models: Vec<DoctorModelOptionDto>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub quota_groups: Vec<QuotaGroupBucketDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_age_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttl_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub switch_epoch: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorUsageResponse {
    pub providers: Vec<ProviderUsageDto>,
    pub checked_at: String,
    pub checked_at_epoch_ms: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorUsageQuery {
    #[serde(default)]
    pub refresh: Option<String>,
}

pub fn provider_group_for_cli(id: &str) -> &'static str {
    match id {
        "codex" => "openai",
        "claude" => "anthropic",
        "agy" => "google",
        "qwen" => "qwen",
        "copilot" => "github",
        "opencode" => "opencode",
        "pi" => "pi",
        "ollama" => "local",
        "cursor" => "cursor",
        _ => "byos",
    }
}

const LIVE_MODEL_CACHE_TTL_SECS: u64 = 300;
const MODELS_DEV_CACHE_TTL_SECS: u64 = 86_400;

struct CachedLiveModels {
    fetched_at: Instant,
    models: Vec<DoctorModelOptionDto>,
}

#[derive(Debug, Clone)]
struct ModelsDevEntryMeta {
    context_window: Option<usize>,
    supported_efforts: Vec<String>,
    supports_reasoning: bool,
    deprecated: bool,
}

struct CachedModelsDevCatalog {
    fetched_at: Instant,
    by_provider_model: HashMap<(String, String), ModelsDevEntryMeta>,
}

fn models_dev_cache() -> &'static RwLock<Option<CachedModelsDevCatalog>> {
    static CACHE: OnceLock<RwLock<Option<CachedModelsDevCatalog>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

fn canonical_models_dev_provider(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "google" | "gemini" => "gemini".to_string(),
        "anthropic" | "claude" => "claude".to_string(),
        "openai" | "codex" => "openai".to_string(),
        "deepseek" => "deepseek".to_string(),
        "openrouter" => "openrouter".to_string(),
        other => other.to_string(),
    }
}

fn parse_models_dev_catalog(raw_json: &str) -> HashMap<(String, String), ModelsDevEntryMeta> {
    let mut map = HashMap::new();
    let Ok(root) = serde_json::from_str::<Value>(raw_json) else {
        return map;
    };
    let Some(providers) = root.as_object() else {
        return map;
    };
    for (prov_key, prov_val) in providers {
        let canon_prov = canonical_models_dev_provider(prov_key);
        if !matches!(
            canon_prov.as_str(),
            "gemini" | "claude" | "openai" | "deepseek" | "openrouter"
        ) {
            continue;
        }
        let Some(models_obj) = prov_val.get("models").and_then(Value::as_object) else {
            continue;
        };
        for (model_key, model_val) in models_obj {
            let ctx = model_val
                .get("limit")
                .and_then(|l| l.get("context"))
                .and_then(Value::as_u64)
                .map(|n| n as usize);
            let supports_reasoning = model_val
                .get("reasoning")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut efforts: Vec<String> = Vec::new();
            if let Some(opts) = model_val.get("reasoning_options") {
                if let Some(arr) = opts.as_array() {
                    for v in arr {
                        if let Some(s) = v.as_str() {
                            efforts.push(s.trim().to_ascii_lowercase());
                        }
                    }
                } else if let Some(obj) = opts.as_object() {
                    if let Some(arr) = obj.get("effort").and_then(Value::as_array) {
                        for v in arr {
                            if let Some(s) = v.as_str() {
                                efforts.push(s.trim().to_ascii_lowercase());
                            }
                        }
                    } else {
                        for k in obj.keys() {
                            let kl = k.trim().to_ascii_lowercase();
                            if matches!(
                                kl.as_str(),
                                "none"
                                    | "minimal"
                                    | "low"
                                    | "medium"
                                    | "high"
                                    | "xhigh"
                                    | "max"
                                    | "ultra"
                            ) {
                                efforts.push(kl);
                            }
                        }
                    }
                }
            }
            let deprecated = model_val
                .get("status")
                .and_then(Value::as_str)
                .is_some_and(|s| s.eq_ignore_ascii_case("deprecated"));
            map.insert(
                (canon_prov.clone(), model_key.trim().to_ascii_lowercase()),
                ModelsDevEntryMeta {
                    context_window: ctx,
                    supported_efforts: efforts,
                    supports_reasoning,
                    deprecated,
                },
            );
        }
    }
    map
}

async fn load_models_dev_catalog() -> Option<HashMap<(String, String), ModelsDevEntryMeta>> {
    if matches!(
        std::env::var("COWOK_OFFLINE_MODEL_CATALOG").as_deref(),
        Ok("1" | "true" | "yes")
    ) {
        return None;
    }
    if let Ok(guard) = models_dev_cache().read() {
        if let Some(ref cached) = *guard {
            if cached.fetched_at.elapsed() < Duration::from_secs(MODELS_DEV_CACHE_TTL_SECS) {
                return Some(cached.by_provider_model.clone());
            }
        }
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2500))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("cowok-design-daemon")
        .build()
        .ok()?;
    let resp = client
        .get("https://models.dev/api.json")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.text().await.ok()?;
    if body.len() > 8 * 1024 * 1024 {
        return None;
    }
    let parsed = parse_models_dev_catalog(&body);
    if parsed.is_empty() {
        return None;
    }
    if let Ok(mut guard) = models_dev_cache().write() {
        *guard = Some(CachedModelsDevCatalog {
            fetched_at: Instant::now(),
            by_provider_model: parsed.clone(),
        });
    }
    Some(parsed)
}

/// Tier-2 Live Metadata Enrichment: hydrates `context_window` and `supported_efforts` from
/// `models.dev/api.json` (24h cached, fail-open offline) without removing brand-new Tier-1 models.
pub(crate) async fn enrich_models_with_models_dev(
    provider: &str,
    models: &mut [DoctorModelOptionDto],
) {
    if models.is_empty() {
        return;
    }
    let Some(catalog) = load_models_dev_catalog().await else {
        return;
    };
    let canon_prov = canonical_models_dev_provider(provider);
    for m in models.iter_mut() {
        let stripped =
            m.id.split_once(':')
                .map(|(_, rest)| rest)
                .unwrap_or(&m.id)
                .trim()
                .to_ascii_lowercase();
        let Some(meta) = catalog.get(&(canon_prov.clone(), stripped)) else {
            continue;
        };
        if m.context_window.is_none() {
            m.context_window = meta.context_window;
        }
        if !meta.supported_efforts.is_empty() {
            m.supported_efforts = meta.supported_efforts.clone();
            if m.default_effort.is_none() {
                m.default_effort = Some(if meta.supported_efforts.iter().any(|e| e == "medium") {
                    "medium".to_string()
                } else {
                    meta.supported_efforts[0].clone()
                });
            }
        } else if meta.supports_reasoning && m.supported_efforts.is_empty() {
            m.supported_efforts = vec!["low".into(), "medium".into(), "high".into()];
            m.default_effort = Some("medium".into());
        }
        if meta.deprecated && m.recommended {
            m.recommended = false;
        }
    }
}

fn live_model_cache() -> &'static RwLock<HashMap<String, CachedLiveModels>> {
    static CACHE: OnceLock<RwLock<HashMap<String, CachedLiveModels>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn get_cached_live_models(cache_key: &str) -> Option<Vec<DoctorModelOptionDto>> {
    let guard = live_model_cache().read().ok()?;
    let entry = guard.get(cache_key)?;
    if entry.fetched_at.elapsed() < Duration::from_secs(LIVE_MODEL_CACHE_TTL_SECS) {
        Some(entry.models.clone())
    } else {
        None
    }
}

fn put_cached_live_models(cache_key: String, models: Vec<DoctorModelOptionDto>) {
    if let Ok(mut guard) = live_model_cache().write() {
        guard.insert(
            cache_key,
            CachedLiveModels {
                fetched_at: Instant::now(),
                models,
            },
        );
    }
}

pub(crate) fn invalidate_cached_live_models(tenant_id: &str, provider_id: &str) {
    let raw = provider_id.trim().to_ascii_lowercase();
    let canon = bot_fleet::canonical_provider_id(&raw);
    if let Ok(mut guard) = live_model_cache().write() {
        guard.remove(&format!("{tenant_id}::{raw}"));
        guard.remove(&format!("{tenant_id}::{canon}"));
    }
}

fn parse_toml_string_field(raw: &str, key: &str) -> Option<String> {
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') {
            continue;
        }
        if let Some((lhs, rhs)) = trimmed.split_once('=') {
            if lhs.trim() == key {
                let val = rhs
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

/// Reads live Codex CLI model catalog + per-model reasoning effort levels from `~/.codex/models_cache.json`
/// and active selection from `~/.codex/config.toml`.
pub fn parse_codex_models_cache_json(
    cache_raw: &str,
    config_raw: Option<&str>,
) -> Vec<DoctorModelOptionDto> {
    let Ok(json) = serde_json::from_str::<Value>(cache_raw) else {
        return Vec::new();
    };
    let Some(arr) = json.get("models").and_then(Value::as_array) else {
        return Vec::new();
    };
    let configured_model = config_raw.and_then(|c| parse_toml_string_field(c, "model"));
    let configured_effort =
        config_raw.and_then(|c| parse_toml_string_field(c, "model_reasoning_effort"));

    let mut out_entries: Vec<(bool, bool, u64, DoctorModelOptionDto)> = Vec::new();
    for item in arr {
        let Some(slug) = item.get("slug").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        let supported_in_api = item
            .get("supported_in_api")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        if slug.is_empty() || slug == "codex-auto-review" || !supported_in_api {
            continue;
        }
        let is_hidden_tier = item
            .get("visibility")
            .and_then(Value::as_str)
            .is_some_and(|v| v.eq_ignore_ascii_case("hide"));
        let priority = item
            .get("priority")
            .and_then(Value::as_u64)
            .unwrap_or(u64::MAX);
        let display = item
            .get("display_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(slug)
            .to_string();
        let ctx = item
            .get("context_window")
            .and_then(Value::as_u64)
            .map(|n| n as usize);
        let efforts: Vec<String> = item
            .get("supported_reasoning_levels")
            .and_then(Value::as_array)
            .map(|lvls| {
                lvls.iter()
                    .filter_map(|l| l.get("effort").and_then(Value::as_str))
                    .map(|s| s.trim().to_ascii_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let is_configured = configured_model
            .as_deref()
            .is_some_and(|m| m.eq_ignore_ascii_case(slug));
        let default_effort = if is_configured && configured_effort.is_some() {
            configured_effort.clone()
        } else {
            item.get("default_reasoning_level")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .or_else(|| efforts.first().cloned())
        };
        out_entries.push((
            !is_configured,
            is_hidden_tier,
            priority,
            DoctorModelOptionDto {
                id: format!("codex:{slug}"),
                label: display,
                provider_id: "codex".to_string(),
                recommended: is_configured,
                context_window: ctx,
                supported_efforts: efforts,
                default_effort,
                source: Some("cli_cache".to_string()),
            },
        ));
    }
    out_entries.sort_by_key(|(not_cfg, is_hidden, priority, _)| (*not_cfg, *is_hidden, *priority));
    let mut out: Vec<DoctorModelOptionDto> =
        out_entries.into_iter().map(|(_, _, _, dto)| dto).collect();
    if !out.is_empty() && !out.iter().any(|m| m.recommended) {
        out[0].recommended = true;
    }
    out
}

fn read_codex_live_models_for_paths(
    cache_path: &Path,
    config_path: &Path,
) -> Result<Vec<DoctorModelOptionDto>, String> {
    let config_raw = std::fs::read_to_string(config_path).ok();
    if let Ok(cache_raw) = std::fs::read_to_string(cache_path) {
        let parsed = parse_codex_models_cache_json(&cache_raw, config_raw.as_deref());
        if !parsed.is_empty() {
            return Ok(parsed);
        }
    }
    if let Some(ref cfg) = config_raw {
        if let Some(model) = parse_toml_string_field(cfg, "model") {
            let (_, efforts, default_eff) = bot_fleet::infer_model_efforts("codex", &model, None);
            let cfg_eff = parse_toml_string_field(cfg, "model_reasoning_effort");
            return Ok(vec![DoctorModelOptionDto {
                id: format!("codex:{model}"),
                label: model,
                provider_id: "codex".to_string(),
                recommended: true,
                context_window: None,
                supported_efforts: efforts,
                default_effort: cfg_eff.or(default_eff),
                source: Some("cli_config".to_string()),
            }]);
        }
    }
    Err(format!(
        "LIVE_MODEL_DISCOVERY_FAILED(codex): no visible models in '{}' and no model configured in '{}'",
        cache_path.display(),
        config_path.display()
    ))
}

fn read_codex_live_models_with_profile(
    tenant_id: Option<&str>,
    profile_key: Option<&str>,
) -> Result<Vec<DoctorModelOptionDto>, String> {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return Err(
            "LIVE_MODEL_DISCOVERY_FAILED(codex): HOME environment variable is not set".to_string(),
        );
    };
    let global_dir = home.join(".codex");
    let mut cache_path = global_dir.join("models_cache.json");
    let mut config_path = global_dir.join("config.toml");

    if let (Some(tid), Some(pk)) = (tenant_id, profile_key) {
        if pk != "default" {
            if let Ok(Some(iso_dir)) =
                bot_fleet::resolve_provider_profile_dir_for_tenant(&home, tid, "codex", pk)
            {
                for cand in [
                    iso_dir.join(".codex/models_cache.json"),
                    iso_dir.join("models_cache.json"),
                ] {
                    if cand.is_file() {
                        cache_path = cand;
                        break;
                    }
                }
                for cand in [
                    iso_dir.join(".codex/config.toml"),
                    iso_dir.join("config.toml"),
                ] {
                    if cand.is_file() {
                        config_path = cand;
                        break;
                    }
                }
            }
        }
    }
    read_codex_live_models_for_paths(&cache_path, &config_path)
}

fn read_claude_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return Err(
            "LIVE_MODEL_DISCOVERY_FAILED(claude): HOME environment variable is not set".to_string(),
        );
    };
    let mut configured_model: Option<String> = None;
    let mut configured_effort: Option<String> = None;
    for rel in [".claude/settings.json", ".claude.json"] {
        if let Ok(raw) = std::fs::read_to_string(home.join(rel)) {
            if let Ok(json) = serde_json::from_str::<Value>(&raw) {
                if configured_model.is_none() {
                    configured_model = json
                        .get("model")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                }
                if configured_effort.is_none() {
                    configured_effort = json
                        .get("effortLevel")
                        .or_else(|| json.get("reasoningEffort"))
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_ascii_lowercase())
                        .filter(|s| !s.is_empty());
                }
            }
        }
    }
    let Some(model) = configured_model else {
        return Err(
            "LIVE_MODEL_DISCOVERY_FAILED(claude): no model configured in ~/.claude/settings.json or ~/.claude.json"
                .to_string(),
        );
    };
    let (_, efforts, def_eff) = bot_fleet::infer_model_efforts("claude", &model, None);
    Ok(vec![DoctorModelOptionDto {
        id: format!("claude:{model}"),
        label: model,
        provider_id: "claude".to_string(),
        recommended: true,
        context_window: None,
        supported_efforts: efforts,
        default_effort: configured_effort.or(def_eff),
        source: Some("cli_config".to_string()),
    }])
}

fn split_agy_effort_variant(model_id: &str, label: &str) -> Option<(String, String, &'static str)> {
    if model_id.to_ascii_lowercase().contains("orchestrator") {
        return None;
    }
    const EFFORT_SUFFIXES: [(&str, &str); 5] = [
        ("-xhigh", "xhigh"),
        ("-high", "high"),
        ("-medium", "medium"),
        ("-low", "low"),
        ("-max", "max"),
    ];
    let lower_id = model_id.to_ascii_lowercase();
    let (matched_suffix, effort) = EFFORT_SUFFIXES
        .iter()
        .find(|(suf, _)| lower_id.ends_with(suf))
        .copied()?;
    let base_id = model_id[..model_id.len() - matched_suffix.len()]
        .trim()
        .to_string();
    if base_id.is_empty() {
        return None;
    }
    let clean_label_src = if label.trim().is_empty() {
        model_id
    } else {
        label.trim()
    };
    let lower_lbl = clean_label_src.to_ascii_lowercase();
    let label_suffix = format!(" ({effort})");
    let base_label = if lower_lbl.ends_with(&label_suffix) {
        clean_label_src[..clean_label_src.len() - label_suffix.len()]
            .trim()
            .to_string()
    } else {
        clean_label_src.to_string()
    };
    let final_label = if base_label.is_empty() {
        base_id.clone()
    } else {
        base_label
    };
    Some((base_id, final_label, effort))
}

fn agy_effort_rank(effort: &str) -> usize {
    match effort {
        "low" => 0,
        "medium" => 1,
        "high" => 2,
        "xhigh" => 3,
        "max" => 4,
        _ => 9,
    }
}

pub fn parse_agy_models_stdout(stdout: &str) -> Vec<DoctorModelOptionDto> {
    let mut out: Vec<DoctorModelOptionDto> = Vec::new();
    let mut index_by_id: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let (m_id, label) = line
            .split_once('\t')
            .map(|(a, b)| (a.trim(), b.trim()))
            .unwrap_or((line, line));
        if m_id.is_empty() || m_id.contains(' ') {
            continue;
        }

        if let Some((base_id, base_label, effort)) = split_agy_effort_variant(m_id, label) {
            let full_id = format!("agy:{base_id}");
            if let Some(&idx) = index_by_id.get(&full_id) {
                let entry = &mut out[idx];
                if !entry.supported_efforts.iter().any(|e| e == effort) {
                    entry.supported_efforts.push(effort.to_string());
                }
                continue;
            }
            let idx = out.len();
            index_by_id.insert(full_id.clone(), idx);
            out.push(DoctorModelOptionDto {
                id: full_id,
                label: base_label,
                provider_id: "agy".to_string(),
                recommended: out.is_empty(),
                context_window: None,
                supported_efforts: vec![effort.to_string()],
                default_effort: Some(effort.to_string()),
                source: Some("live_cli".to_string()),
            });
            continue;
        }

        let full_id = format!("agy:{m_id}");
        if index_by_id.contains_key(&full_id) {
            continue;
        }
        let (_, supported_efforts, default_effort) =
            bot_fleet::infer_model_efforts("agy", m_id, None);
        let idx = out.len();
        index_by_id.insert(full_id.clone(), idx);
        out.push(DoctorModelOptionDto {
            id: full_id,
            label: if label.is_empty() {
                m_id.to_string()
            } else {
                label.to_string()
            },
            provider_id: "agy".to_string(),
            recommended: out.is_empty(),
            context_window: None,
            supported_efforts,
            default_effort,
            source: Some("live_cli".to_string()),
        });
    }
    for entry in &mut out {
        if !entry.supported_efforts.is_empty() {
            entry
                .supported_efforts
                .sort_by_key(|e| agy_effort_rank(e.as_str()));
        }
    }
    out
}

pub fn parse_gemini_cli_models_stdout(stdout: &str) -> Vec<DoctorModelOptionDto> {
    let mut auto_preferred: Vec<String> = Vec::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        if let Some(idx) = line.find("Let Gemini CLI decide the best model for the task:") {
            let tail = &line[idx + "Let Gemini CLI decide the best model for the task:".len()..];
            auto_preferred = tail
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            break;
        }
    }
    let mut out = Vec::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        let Some((m_id, _)) = line.split_once(" (") else {
            continue;
        };
        let clean_id = m_id.trim();
        if clean_id.is_empty() || clean_id.eq_ignore_ascii_case("auto") || clean_id.contains(' ') {
            continue;
        }
        if out
            .iter()
            .any(|m: &DoctorModelOptionDto| m.id == format!("gemini:{clean_id}"))
        {
            continue;
        }
        let (_, supported_efforts, default_effort) =
            bot_fleet::infer_model_efforts("gemini", clean_id, None);
        out.push(DoctorModelOptionDto {
            id: format!("gemini:{clean_id}"),
            label: clean_id.to_string(),
            provider_id: "gemini".to_string(),
            recommended: auto_preferred
                .first()
                .is_some_and(|pref| pref.eq_ignore_ascii_case(clean_id)),
            context_window: Some(1_048_576),
            supported_efforts,
            default_effort,
            source: Some("live_cli".to_string()),
        });
    }
    if !out.is_empty() && !out.iter().any(|m| m.recommended) {
        out[0].recommended = true;
    }
    out
}

fn run_cli_list_models_cached(
    cache: &'static OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>>,
    cli_name: &str,
    args: &[&str],
) -> Result<Vec<DoctorModelOptionDto>, String> {
    let lock =
        cache.get_or_init(|| RwLock::new((Instant::now() - Duration::from_secs(120), Vec::new())));
    if let Ok(guard) = lock.read() {
        if !guard.1.is_empty() && guard.0.elapsed() < Duration::from_secs(60) {
            return Ok(guard.1.clone());
        }
    }
    let Some(exe) = resolve_cli_binary_path_pub(cli_name) else {
        return Err(format!(
            "LIVE_MODEL_DISCOVERY_FAILED({cli_name}): CLI binary '{cli_name}' not found in PATH"
        ));
    };
    let mut cmd = std::process::Command::new(exe);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| {
        format!("LIVE_MODEL_DISCOVERY_FAILED({cli_name}): failed to spawn CLI: {e}")
    })?;
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "LIVE_MODEL_DISCOVERY_FAILED({cli_name}): timed out after 10s running `{} {}`",
                    cli_name,
                    args.join(" ")
                ));
            }
        }
    }
    let output = child.wait_with_output().map_err(|e| {
        format!("LIVE_MODEL_DISCOVERY_FAILED({cli_name}): failed reading CLI output: {e}")
    })?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() {
        let err_snippet: String = stderr.trim().chars().take(240).collect();
        return Err(format!(
            "LIVE_MODEL_DISCOVERY_FAILED({cli_name}): CLI exited with {:?}: {}",
            output.status.code(),
            err_snippet
        ));
    }
    let out = match cli_name {
        "agy" => parse_agy_models_stdout(&stdout),
        "gemini" => parse_gemini_cli_models_stdout(&stdout),
        "opencode" => parse_opencode_models_stdout(&stdout),
        "pi" => parse_pi_models_stdout(&stdout),
        "ollama" => parse_ollama_list_stdout(&stdout),
        _ => Vec::new(),
    };
    if out.is_empty() {
        let err_snippet: String = stderr.trim().chars().take(200).collect();
        return Err(format!(
            "LIVE_MODEL_DISCOVERY_FAILED({cli_name}): CLI returned 0 parseable models (stderr: {err_snippet})"
        ));
    }
    if let Ok(mut guard) = lock.write() {
        *guard = (Instant::now(), out.clone());
    }
    Ok(out)
}

pub fn parse_opencode_models_stdout(stdout: &str) -> Vec<DoctorModelOptionDto> {
    let mut out = Vec::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("NAME") || line.contains(' ') {
            continue;
        }
        let id = format!("opencode:{line}");
        if out.iter().any(|m: &DoctorModelOptionDto| m.id == id) {
            continue;
        }
        let label = line.split('/').next_back().unwrap_or(line).to_string();
        let (_, supported_efforts, default_effort) =
            bot_fleet::infer_model_efforts("opencode", line, None);
        out.push(DoctorModelOptionDto {
            id,
            label,
            provider_id: "opencode".to_string(),
            recommended: out.is_empty(),
            context_window: None,
            supported_efforts,
            default_effort,
            source: Some("live_cli".to_string()),
        });
    }
    out
}

pub fn parse_pi_models_stdout(stdout: &str) -> Vec<DoctorModelOptionDto> {
    let mut out = Vec::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        if line.is_empty() || line.to_ascii_lowercase().starts_with("no models") {
            continue;
        }
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 2
            || cols[0].starts_with('-')
            || cols[0].starts_with('=')
            || matches!(
                cols[0].to_ascii_lowercase().as_str(),
                "no" | "none" | "error" | "provider"
            )
            || matches!(
                cols[1].to_ascii_lowercase().as_str(),
                "model" | "models" | "found" | "available"
            )
        {
            continue;
        }
        let provider = cols[0].trim();
        let model = cols[1].trim();
        if provider.is_empty() || model.is_empty() {
            continue;
        }
        let combined = if model.contains('/') {
            model.to_string()
        } else {
            format!("{provider}/{model}")
        };
        let id = format!("pi:{combined}");
        if out.iter().any(|m: &DoctorModelOptionDto| m.id == id) {
            continue;
        }
        let (_, supported_efforts, default_effort) =
            bot_fleet::infer_model_efforts("pi", &combined, None);
        out.push(DoctorModelOptionDto {
            id,
            label: combined,
            provider_id: "pi".to_string(),
            recommended: out.is_empty(),
            context_window: None,
            supported_efforts,
            default_effort,
            source: Some("live_cli".to_string()),
        });
    }
    out
}

pub fn parse_ollama_list_stdout(stdout: &str) -> Vec<DoctorModelOptionDto> {
    let mut out = Vec::new();
    for raw in stdout.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("NAME") {
            continue;
        }
        let Some(name) = line.split_whitespace().next() else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let id = format!("ollama:{name}");
        if out.iter().any(|m: &DoctorModelOptionDto| m.id == id) {
            continue;
        }
        let (_, supported_efforts, default_effort) =
            bot_fleet::infer_model_efforts("ollama", name, None);
        out.push(DoctorModelOptionDto {
            id,
            label: name.to_string(),
            provider_id: "ollama".to_string(),
            recommended: out.is_empty(),
            context_window: None,
            supported_efforts,
            default_effort,
            source: Some("local_cli".to_string()),
        });
    }
    out
}

fn read_opencode_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    static OPENCODE_LIVE_CACHE: OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>> =
        OnceLock::new();
    run_cli_list_models_cached(&OPENCODE_LIVE_CACHE, "opencode", &["models"])
}

fn read_pi_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    static PI_LIVE_CACHE: OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>> = OnceLock::new();
    run_cli_list_models_cached(&PI_LIVE_CACHE, "pi", &["--list-models"])
}

fn read_ollama_cli_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    static OLLAMA_LIVE_CACHE: OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>> =
        OnceLock::new();
    run_cli_list_models_cached(&OLLAMA_LIVE_CACHE, "ollama", &["list"])
}

fn read_copilot_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    if let Ok(home) = std::env::var("HOME") {
        let cfg_path = PathBuf::from(home).join(".copilot/config.json");
        if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(m) = val
                    .get("model")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
                {
                    let (_, supported_efforts, default_effort) =
                        bot_fleet::infer_model_efforts("copilot", m, None);
                    return Ok(vec![DoctorModelOptionDto {
                        id: format!("copilot:{m}"),
                        label: m.to_string(),
                        provider_id: "copilot".to_string(),
                        recommended: true,
                        context_window: None,
                        supported_efforts,
                        default_effort,
                        source: Some("cli_config".to_string()),
                    }]);
                }
            }
        }
    }
    Err("LIVE_MODEL_DISCOVERY_FAILED(copilot): no explicit model configured in ~/.copilot/config.json and copilot CLI exposes no model-list subcommand".to_string())
}

fn read_agy_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    static AGY_LIVE_CACHE: OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>> = OnceLock::new();
    run_cli_list_models_cached(&AGY_LIVE_CACHE, "agy", &["models"])
}

fn read_gemini_cli_live_models() -> Result<Vec<DoctorModelOptionDto>, String> {
    static GEMINI_LIVE_CACHE: OnceLock<RwLock<(Instant, Vec<DoctorModelOptionDto>)>> =
        OnceLock::new();
    run_cli_list_models_cached(&GEMINI_LIVE_CACHE, "gemini", &["models", "list"])
}

pub fn discover_live_models_for_cli_with_profile(
    id: &str,
    tenant_id: Option<&str>,
    profile_key: Option<&str>,
) -> Result<Vec<DoctorModelOptionDto>, String> {
    match id.trim().to_ascii_lowercase().as_str() {
        "codex" => read_codex_live_models_with_profile(tenant_id, profile_key),
        "claude" => read_claude_live_models(),
        "agy" => read_agy_live_models(),
        "gemini" => read_gemini_cli_live_models(),
        "opencode" => read_opencode_live_models(),
        "pi" => read_pi_live_models(),
        "ollama" => read_ollama_cli_live_models(),
        "copilot" => read_copilot_live_models(),
        other => Err(format!(
            "LIVE_MODEL_DISCOVERY_FAILED({other}): CLI '{other}' has no live model catalog command or cache configured"
        )),
    }
}

pub fn discover_live_models_for_cli(id: &str) -> Result<Vec<DoctorModelOptionDto>, String> {
    discover_live_models_for_cli_with_profile(id, None, None)
}

fn decode_b64_url_segment(seg: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in seg.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            b'=' => break,
            _ => return None,
        };
        buf = (buf << 6) | u32::from(val);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

fn email_from_jwt_payload(jwt: &str) -> Option<String> {
    let seg = jwt.split('.').nth(1)?;
    let bytes = decode_b64_url_segment(seg)?;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    let email = v.get("email").and_then(Value::as_str)?.trim();
    if email.contains('@') && email.len() <= 160 {
        Some(email.to_string())
    } else {
        None
    }
}

pub(crate) fn extract_cli_account_label_for_profile_and_tenant(
    id: &str,
    home: &Path,
    tenant_id: &str,
    profile_key: &str,
) -> Option<String> {
    if profile_key == "default" {
        return extract_cli_account_label_in_home(id, home);
    }
    let profile_dir =
        bot_fleet::resolve_provider_profile_dir_for_tenant(home, tenant_id, id, profile_key)
            .ok()
            .flatten()?;
    if !profile_dir.is_dir() {
        return None;
    }
    match id {
        "codex" => extract_codex_label_at(&profile_dir.join("auth.json")),
        "claude" => extract_claude_label_at(&profile_dir.join(".claude.json")),
        "agy" => extract_agy_label(&profile_dir),
        _ => None,
    }
}

pub fn extract_cli_account_label(id: &str) -> Option<String> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    extract_cli_account_label_in_home(id, &home)
}

fn extract_cli_account_label_in_home(id: &str, home: &Path) -> Option<String> {
    match id {
        "codex" => extract_codex_label(home),
        "claude" => extract_claude_label(home),
        "agy" => extract_agy_label(home),
        "gemini" => extract_gemini_label(home),
        "opencode" => has_any_nonempty(
            home,
            &[
                ".config/opencode/opencode.jsonc",
                ".local/share/opencode/auth.json",
            ],
        )
        .then(|| "Local OpenCode config".to_string()),
        "qwen" => has_any_nonempty(home, &[".qwen/oauth_creds.json", ".qwen/settings.json"])
            .then(|| "Qwen local profile".to_string()),
        "pi" => has_any_nonempty(home, &[".pi/agent/auth.json", ".pi/agent/settings.json"])
            .then(|| "Pi local agent".to_string()),
        "copilot" => extract_gh_label(home),
        _ => None,
    }
}

fn has_any_nonempty(home: &Path, subpaths: &[&str]) -> bool {
    subpaths.iter().any(|rel| {
        let p = home.join(rel);
        p.is_file() && std::fs::metadata(&p).map(|m| m.len() > 2).unwrap_or(false)
    })
}

fn extract_codex_label(home: &Path) -> Option<String> {
    extract_codex_label_at(&home.join(".codex/auth.json"))
}

fn extract_codex_label_at(auth_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(auth_path).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    if let Some(tok) = json
        .get("tokens")
        .and_then(|t| t.get("id_token"))
        .and_then(Value::as_str)
    {
        if let Some(email) = email_from_jwt_payload(tok) {
            return Some(email);
        }
    }
    json.get("auth_mode")
        .and_then(Value::as_str)
        .map(|m| format!("Codex ({m})"))
}

fn extract_claude_label(home: &Path) -> Option<String> {
    extract_claude_label_at(&home.join(".claude.json"))
}

fn extract_claude_label_at(cfg_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(cfg_path).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    json.get("oauthAccount")
        .and_then(|o| o.get("emailAddress"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn parse_agy_login_status_email(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Signed in as ") {
            let token = rest
                .split_whitespace()
                .next()?
                .trim_matches(|c: char| matches!(c, '(' | ')' | ',' | '.' | ';' | '"' | '\''));
            if token.contains('@') && token.len() <= 160 {
                return Some(token.to_string());
            }
        }
    }
    None
}

fn extract_agy_login_status_email(home: &Path) -> Option<String> {
    if !home
        .join(".gemini/antigravity-cli/antigravity-oauth-token")
        .is_file()
    {
        return None;
    }
    let exe = resolve_cli_binary_path_pub("agy")?;
    let mut cmd = std::process::Command::new(exe);
    cmd.args(["login", "--status"]).env_clear();
    for var in ["PATH", "USER", "LOGNAME", "TERM", "LANG", "TMPDIR"] {
        if let Ok(val) = std::env::var(var) {
            cmd.env(var, val);
        }
    }
    cmd.env("HOME", home)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(25));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let out = child.wait_with_output().ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_agy_login_status_email(&stdout)
}

fn extract_agy_label(home: &Path) -> Option<String> {
    extract_agy_token_email_at(&home.join(".gemini/antigravity-cli/antigravity-oauth-token"))
        .or_else(|| extract_gemini_label(home))
        .or_else(|| extract_agy_login_status_email(home))
}

fn extract_gemini_label(home: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(home.join(".gemini/google_accounts.json")).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    json.get("active")
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn extract_gh_label(home: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(home.join(".config/gh/hosts.yml")).ok()?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("user:") {
            let user = rest.trim().trim_matches('"');
            if !user.is_empty() {
                return Some(format!("@{user}"));
            }
        }
    }
    None
}

fn epoch_sec_to_iso(sec: i64) -> Option<(String, i64)> {
    let ms = sec.checked_mul(1000)?;
    DateTime::<Utc>::from_timestamp(sec, 0).map(|dt| (dt.to_rfc3339(), ms))
}

fn parse_codex_window(win: &Value, now_ms: i64) -> Option<QuotaWindowDto> {
    let used = win.get("used_percent").and_then(Value::as_f64)?;
    let clamped_used = used.clamp(0.0, 100.0);
    let remaining = (100.0 - clamped_used).max(0.0);
    let window_minutes = win.get("window_minutes").and_then(Value::as_i64);
    let (resets_at, resets_at_epoch_ms, reset_passed) =
        match win.get("resets_at").and_then(Value::as_i64) {
            Some(sec) => match epoch_sec_to_iso(sec) {
                Some((iso, ms)) => (Some(iso), Some(ms), ms <= now_ms),
                None => (None, None, false),
            },
            None => (None, None, false),
        };
    Some(QuotaWindowDto {
        available: true,
        used_percent: Some(clamped_used),
        remaining_percent: Some(remaining),
        resets_at,
        resets_at_epoch_ms,
        window_minutes,
        reset_passed,
    })
}

fn collect_recent_codex_logs(dir: &Path, files: &mut Vec<(SystemTime, PathBuf)>, depth: u8) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_recent_codex_logs(&p, files, depth + 1);
        } else if p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            let mtime = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            files.push((mtime, p));
        }
    }
}

struct CodexQuotaSnapshot {
    plan: Option<String>,
    five_hour: Option<QuotaWindowDto>,
    weekly: Option<QuotaWindowDto>,
    note: Option<String>,
}

fn read_latest_codex_quota_for_profile(
    now_ms: i64,
    tenant_id: &str,
    profile_key: &str,
) -> CodexQuotaSnapshot {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return CodexQuotaSnapshot {
            plan: None,
            five_hour: None,
            weekly: None,
            note: None,
        };
    };
    let sessions_dir = if profile_key != "default" {
        bot_fleet::resolve_provider_profile_dir_for_tenant(&home, tenant_id, "codex", profile_key)
            .ok()
            .flatten()
            .map(|p| p.join("sessions"))
            .unwrap_or_else(|| home.join(".codex/sessions"))
    } else {
        home.join(".codex/sessions")
    };
    let mut files = Vec::new();
    collect_recent_codex_logs(&sessions_dir, &mut files, 0);
    files.sort_by_key(|a| std::cmp::Reverse(a.0));

    for (_, path) in files.into_iter().take(20) {
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        for line in raw.lines().rev() {
            if !line.contains("rate_limits") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let rl = v
                .get("payload")
                .and_then(|p| p.get("rate_limits"))
                .or_else(|| v.get("rate_limits"));
            let Some(rl) = rl else {
                continue;
            };
            let five_hour = rl
                .get("primary")
                .and_then(|w| parse_codex_window(w, now_ms));
            let weekly = rl
                .get("secondary")
                .and_then(|w| parse_codex_window(w, now_ms));
            if five_hour.is_some() || weekly.is_some() {
                let plan = rl
                    .get("plan_type")
                    .and_then(Value::as_str)
                    .map(|s| format!("ChatGPT {s}"));
                return CodexQuotaSnapshot {
                    plan,
                    five_hour,
                    weekly,
                    note: None,
                };
            }
        }
    }
    CodexQuotaSnapshot {
        plan: Some("ChatGPT / Codex CLI".to_string()),
        five_hour: None,
        weekly: None,
        note: Some("Chưa có log rate_limits cục bộ từ phiên Codex gần đây.".to_string()),
    }
}

async fn fetch_ollama_models(
    configured_endpoint: Option<&str>,
) -> Option<Vec<DoctorModelOptionDto>> {
    let tags_url =
        crate::routes::doctor_vault::resolve_explicit_ollama_tags_url(configured_endpoint)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(350))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let resp = client.get(&tags_url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let models = body.get("models")?.as_array()?;
    let mapped: Vec<DoctorModelOptionDto> = models
        .iter()
        .take(12)
        .filter_map(|m| m.get("name").and_then(Value::as_str))
        .enumerate()
        .map(|(idx, name)| {
            let (_, supported_efforts, default_effort) =
                bot_fleet::infer_model_efforts("byos", name, None);
            DoctorModelOptionDto {
                id: format!("ollama:{name}"),
                label: format!("{name} (Ollama Local)"),
                provider_id: "ollama".to_string(),
                recommended: idx == 0,
                context_window: None,
                supported_efforts,
                default_effort,
                source: Some("live_api".to_string()),
            }
        })
        .collect();
    if mapped.is_empty() {
        None
    } else {
        Some(mapped)
    }
}

pub async fn enrich_cli_tool_dto(mut dto: CliDoctorToolDto) -> CliDoctorToolDto {
    dto.provider_group = Some(provider_group_for_cli(&dto.id).to_string());
    if dto.installed {
        dto.account_label = extract_cli_account_label(&dto.id).or(dto.account_label);
    }
    let models = if !dto.installed {
        Vec::new()
    } else if dto.id == "ollama" {
        if dto.authenticated {
            fetch_ollama_models(None).await.unwrap_or_default()
        } else {
            Vec::new()
        }
    } else {
        match discover_live_models_for_cli(&dto.id) {
            Ok(live) => live,
            Err(err) => {
                if dto.authenticated && dto.auth_reason.is_none() {
                    dto.auth_reason = Some(err);
                }
                Vec::new()
            }
        }
    };
    dto.models = models;
    dto
}

fn display_name_for_byok_provider(canon: &str) -> &'static str {
    match canon {
        "gemini" => "Google Gemini API",
        "claude" => "Anthropic Claude API",
        "openai" => "OpenAI API",
        "deepseek" => "DeepSeek API",
        "openrouter" => "OpenRouter API",
        "byos" => "Custom BYOS Gateway",
        _ => "BYOK Provider",
    }
}

fn provider_group_for_byok(canon: &str) -> &'static str {
    match canon {
        "gemini" => "google",
        "claude" => "anthropic",
        "openai" => "openai",
        "deepseek" => "deepseek",
        "openrouter" => "openrouter",
        _ => "byok",
    }
}

fn registry_models_for_provider(
    entries: &[bot_fleet::ModelRegistryEntry],
    canon_provider: &str,
) -> Vec<DoctorModelOptionDto> {
    entries
        .iter()
        .filter(|e| e.enabled && bot_fleet::canonical_provider_id(&e.provider_id) == canon_provider)
        .map(|e| DoctorModelOptionDto {
            id: format!("{canon_provider}:{}", e.model_id),
            label: e.display_name.clone(),
            provider_id: canon_provider.to_string(),
            recommended: e.is_default_for_provider,
            context_window: Some(e.context_window),
            supported_efforts: e.supported_efforts.clone(),
            default_effort: e.default_effort.clone(),
            source: Some("registry".to_string()),
        })
        .collect()
}

fn lookup_active_profile_sync(
    state: &DaemonAppState,
    tenant_id: &str,
    provider_id: &str,
) -> (String, Option<String>, bool) {
    let Ok(conn) = state.registry.pool().connection() else {
        return ("default".to_string(), None, true);
    };
    let res: Result<Option<(String, String, String)>, rusqlite::Error> =
        rusqlite::OptionalExtension::optional(conn.query_row(
            "SELECT profile_key, account_label, auth_method
             FROM byos_accounts
             WHERE tenant_id = ?1 AND provider_id = ?2 AND is_active = 1
             LIMIT 1",
            rusqlite::params![tenant_id, provider_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ));
    match res {
        Ok(Some((pk, lbl, auth_m))) => (pk, Some(lbl), auth_m != "cli_oauth_pending"),
        _ => ("default".to_string(), None, true),
    }
}

pub async fn handle_get_doctor_usage(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Query(query): Query<DoctorUsageQuery>,
) -> Json<DoctorUsageResponse> {
    let now = Utc::now();
    let now_ms = now.timestamp_millis();
    let now_iso = now.to_rfc3339();
    let force_refresh = matches!(
        query.refresh.as_deref().map(str::trim),
        Some("1" | "true" | "yes")
    );
    let tenant_id = principal.tenant_id.clone();

    let state_scan = state.clone();
    let tid_scan = tenant_id.clone();
    let blocking_scan = tokio::task::spawn_blocking(move || {
        // Capture `byos_switch_epoch` cleanly relative to DB profile reads (seqlock retry)
        // so a concurrent account switch never pairs a stale profile with a post-switch epoch.
        let (codex_pk, codex_db_lbl, agy_pk, agy_db_lbl, captured_epoch) = {
            let mut attempt = 0u8;
            loop {
                let epoch_before = state_scan
                    .byos_switch_epoch
                    .load(std::sync::atomic::Ordering::SeqCst);
                let (c_pk, c_lbl, _) = lookup_active_profile_sync(&state_scan, &tid_scan, "codex");
                let (a_pk, a_lbl, _) = lookup_active_profile_sync(&state_scan, &tid_scan, "agy");
                let epoch_after = state_scan
                    .byos_switch_epoch
                    .load(std::sync::atomic::Ordering::SeqCst);
                if epoch_before == epoch_after || attempt >= 2 {
                    break (c_pk, c_lbl, a_pk, a_lbl, epoch_before);
                }
                attempt += 1;
            }
        };
        let home_dir = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        let mut codex_snapshot: Option<CodexQuotaSnapshot> = None;
        let mut agy_installed = false;
        let mut discovered = Vec::new();
        for def in SUPPORTED_CLI_DEFINITIONS_PUB.iter().copied() {
            let installed = resolve_cli_binary_path_pub(def.command).is_some();
            if !installed && def.id != "ollama" {
                continue;
            }
            if def.id == "codex" && installed {
                codex_snapshot = Some(read_latest_codex_quota_for_profile(
                    now_ms, &tid_scan, &codex_pk,
                ));
            }
            if def.id == "agy" && installed {
                agy_installed = true;
            }
            let account_label = match def.id {
                "codex" => extract_cli_account_label_for_profile_and_tenant(
                    "codex", &home_dir, &tid_scan, &codex_pk,
                )
                .or_else(|| codex_db_lbl.clone()),
                "agy" => {
                    if agy_pk == "default" {
                        extract_agy_token_email_at(
                            &home_dir.join(".gemini/antigravity-cli/antigravity-oauth-token"),
                        )
                        .or_else(|| agy_db_lbl.clone())
                        .or_else(|| extract_cli_account_label("agy"))
                    } else {
                        let iso_dir = bot_fleet::resolve_provider_profile_dir_for_tenant(
                            &home_dir, &tid_scan, "agy", &agy_pk,
                        )
                        .ok()
                        .flatten();
                        match iso_dir {
                            Some(d)
                                if d.is_dir() && check_passive_auth_in_home("agy", &d, false) =>
                            {
                                extract_agy_token_email_at(
                                    &d.join(".gemini/antigravity-cli/antigravity-oauth-token"),
                                )
                                .or_else(|| agy_db_lbl.clone())
                                .or_else(|| Some(format!("agy ({agy_pk})")))
                            }
                            _ => None,
                        }
                    }
                }
                _ => extract_cli_account_label(def.id),
            };
            discovered.push((def, installed, account_label));
        }
        let (byok_creds, _) = load_tenant_byok_credentials(&state_scan, &tid_scan);
        let registry_entries = load_tenant_model_registry(&state_scan, &tid_scan);
        (
            discovered,
            codex_snapshot,
            codex_pk,
            codex_db_lbl,
            agy_installed,
            agy_pk,
            agy_db_lbl,
            captured_epoch,
            byok_creds,
            registry_entries,
        )
    })
    .await
    .unwrap_or_else(|_| {
        (
            Vec::new(),
            None,
            "default".to_string(),
            None,
            false,
            "default".to_string(),
            None,
            state
                .byos_switch_epoch
                .load(std::sync::atomic::Ordering::SeqCst),
            Vec::new(),
            Vec::new(),
        )
    });

    let (
        discovered,
        codex_snapshot,
        codex_pk,
        codex_db_lbl,
        agy_installed,
        agy_pk,
        agy_db_lbl,
        captured_epoch,
        byok_creds,
        registry_entries,
    ) = blocking_scan;
    let agy_quota_snap: Option<AgyQuotaCollectionResult> = if agy_installed {
        Some(
            get_agy_quota_cached_or_trigger(
                &tenant_id,
                &agy_pk,
                captured_epoch,
                Some(std::sync::Arc::clone(&state.byos_switch_epoch)),
                force_refresh,
                agy_db_lbl.as_deref(),
            )
            .await,
        )
    } else {
        None
    };
    let ollama_installed = discovered
        .iter()
        .any(|(def, installed, _)| def.id == "ollama" && *installed);
    let configured_ollama_endpoint = byok_creds
        .iter()
        .find(|c| {
            matches!(
                c.provider_id.trim().to_ascii_lowercase().as_str(),
                "ollama" | "byos"
            )
        })
        .and_then(|c| c.endpoint_url.as_deref());
    let ollama_live = if ollama_installed {
        fetch_ollama_models(configured_ollama_endpoint).await
    } else {
        None
    };

    // Live model discovery for connected BYOK Vault providers (5-min TTL cache, bypassed by ?refresh=1)
    let mut live_byok_models: HashMap<String, Vec<DoctorModelOptionDto>> = HashMap::new();
    let mut providers = Vec::new();
    let mut seen_byok_canons: std::collections::HashSet<String> = std::collections::HashSet::new();

    for cred in &byok_creds {
        let raw_base = cred
            .provider_id
            .trim()
            .to_ascii_lowercase()
            .split("::")
            .next()
            .unwrap_or("")
            .to_string();
        if matches!(
            raw_base.as_str(),
            "gemini_decision_1"
                | "gemini-decision-1"
                | "google_ai_studio"
                | "typesafe"
                | "typesafe_jev"
        ) {
            continue;
        }
        let canon = bot_fleet::canonical_provider_id(&cred.provider_id);
        if !seen_byok_canons.insert(canon.clone()) {
            continue;
        }
        let cache_key = format!("{}::{}", tenant_id, canon);
        let cached = if force_refresh {
            None
        } else {
            get_cached_live_models(&cache_key)
        };
        let models = if let Some(hit) = cached {
            hit
        } else {
            let endpoint = cred.endpoint_url.as_deref().unwrap_or("");
            let (valid, _st, _msg, _http, discovered_live) =
                probe_provider_and_discover_models(&canon, cred.api_key.as_str(), endpoint).await;
            if valid && !discovered_live.is_empty() {
                put_cached_live_models(cache_key, discovered_live.clone());
                let state_up = state.clone();
                let tid_up = tenant_id.clone();
                let pid_up = canon.clone();
                let to_persist = discovered_live.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    upsert_discovered_models_for_tenant(&state_up, &tid_up, &pid_up, &to_persist);
                })
                .await;
                discovered_live
            } else {
                registry_models_for_provider(&registry_entries, &canon)
            }
        };
        live_byok_models.insert(canon.clone(), models.clone());
        providers.push(ProviderUsageDto {
            id: format!("byok-{canon}"),
            name: display_name_for_byok_provider(&canon).to_string(),
            provider_group: provider_group_for_byok(&canon).to_string(),
            status: "ready".to_string(),
            account_label: Some("API Key (BYOK Vault)".to_string()),
            plan: Some("API Key · Live Sync".to_string()),
            ok: true,
            note: Some(format!("{} mô hình đồng bộ trực tiếp từ API", models.len())),
            checked_at: now_iso.clone(),
            checked_at_epoch_ms: now_ms,
            five_hour: None,
            weekly: None,
            compliance_lane: Some("byok_api".to_string()),
            compliance_note: Some(
                "Official API Key · 100% ToS Compliant (Parallel OK)".to_string(),
            ),
            models,
            quota_groups: Vec::new(),
            quota_source: None,
            quota_status: None,
            profile_key: None,
            cache_age_seconds: None,
            ttl_seconds: None,
            switch_epoch: None,
        });
    }

    for (def, installed, account_label) in discovered {
        let is_ollama_ready = def.id == "ollama" && ollama_live.is_some();
        let (
            five_hour,
            weekly,
            plan,
            note,
            quota_groups,
            quota_source,
            quota_status,
            profile_key,
            cache_age_seconds,
            ttl_seconds,
            switch_epoch,
        ) = match def.id {
            "codex" => codex_snapshot.as_ref().map_or(
                (
                    None,
                    None,
                    None,
                    None,
                    Vec::new(),
                    None,
                    None,
                    Some(codex_pk.clone()),
                    None,
                    Some(15),
                    Some(captured_epoch),
                ),
                |snap| {
                    let db_email = codex_db_lbl
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| s.contains('@') && !s.chars().any(char::is_whitespace));
                    let live_email = account_label
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| s.contains('@') && !s.chars().any(char::is_whitespace));
                    if let (Some(expected), Some(actual)) = (db_email, live_email) {
                        if !expected.eq_ignore_ascii_case(actual) {
                            return (
                                None,
                                None,
                                snap.plan.clone(),
                                Some(format!(
                                    "IDENTITY_MISMATCH: Codex CLI đang đăng nhập bằng {actual}, khác với tài khoản profile {expected}. Đã chặn hiển thị quota sai tài khoản."
                                )),
                                Vec::new(),
                                Some("codex_identity_mismatch".to_string()),
                                Some("UNAVAILABLE".to_string()),
                                Some(codex_pk.clone()),
                                Some(0),
                                Some(15),
                                Some(captured_epoch),
                            );
                        }
                    }
                    let has_win = snap.five_hour.is_some() || snap.weekly.is_some();
                    (
                        snap.five_hour.clone(),
                        snap.weekly.clone(),
                        snap.plan.clone(),
                        snap.note.clone(),
                        Vec::new(),
                        Some(
                            if has_win {
                                "codex_session_jsonl"
                            } else {
                                "unavailable"
                            }
                            .to_string(),
                        ),
                        Some(if has_win { "LIVE" } else { "UNAVAILABLE" }.to_string()),
                        Some(codex_pk.clone()),
                        Some(0),
                        Some(15),
                        Some(captured_epoch),
                    )
                },
            ),
            "agy" => agy_quota_snap.as_ref().map_or(
                (
                    None,
                    None,
                    None,
                    None,
                    Vec::new(),
                    None,
                    None,
                    Some(agy_pk.clone()),
                    None,
                    Some(300),
                    Some(captured_epoch),
                ),
                |snap| {
                    (
                        snap.five_hour.clone(),
                        snap.weekly.clone(),
                        None,
                        snap.note.clone(),
                        snap.quota_groups.clone(),
                        Some(snap.quota_source.clone()),
                        Some(snap.quota_status.clone()),
                        Some(snap.profile_key.clone()),
                        Some(snap.cache_age_seconds),
                        Some(snap.ttl_seconds),
                        Some(snap.switch_epoch),
                    )
                },
            ),
            "ollama" => (
                None,
                None,
                Some("Local Runtime".to_string()),
                if is_ollama_ready {
                    Some("Local GPU / CPU runtime unlimited".to_string())
                } else {
                    Some("Ollama daemon offline".to_string())
                },
                Vec::new(),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
            _ => (
                None,
                None,
                None,
                None,
                Vec::new(),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        };
        let mut note = note;
        let models = if !installed {
            Vec::new()
        } else if def.id == "ollama" {
            ollama_live.clone().unwrap_or_default()
        } else if def.id == "claude" {
            if let Some(live_cl) = live_byok_models.get("claude") {
                live_cl.clone()
            } else {
                match discover_live_models_for_cli("claude") {
                    Ok(live) => live,
                    Err(err) => {
                        note = Some(match note {
                            Some(prev) if !prev.trim().is_empty() => format!("{prev} · {err}"),
                            _ => err,
                        });
                        Vec::new()
                    }
                }
            }
        } else {
            let pk_opt = match def.id {
                "codex" => Some(codex_pk.as_str()),
                "agy" => Some(agy_pk.as_str()),
                _ => None,
            };
            match discover_live_models_for_cli_with_profile(def.id, Some(&tenant_id), pk_opt) {
                Ok(live) => live,
                Err(err) => {
                    note = Some(match note {
                        Some(prev) if !prev.trim().is_empty() => format!("{prev} · {err}"),
                        _ => err,
                    });
                    Vec::new()
                }
            }
        };
        let ok = if def.id == "ollama" {
            is_ollama_ready
        } else {
            account_label.is_some()
        };
        let (compliance_lane, compliance_note) = if def.id == "ollama" {
            (
                Some("local_runtime".to_string()),
                Some("Local Runtime · Zero-Egress".to_string()),
            )
        } else {
            (
                Some("byos_local_cli".to_string()),
                Some(
                    "Official Local CLI Subprocess · Zero OAuth Token Extraction · Concurrency=1"
                        .to_string(),
                ),
            )
        };
        providers.push(ProviderUsageDto {
            id: def.id.to_string(),
            name: def.name.to_string(),
            provider_group: provider_group_for_cli(def.id).to_string(),
            status: if ok {
                "ready".to_string()
            } else if installed {
                "auth_needed".to_string()
            } else {
                "not_installed".to_string()
            },
            account_label,
            plan,
            ok,
            note,
            checked_at: now_iso.clone(),
            checked_at_epoch_ms: now_ms,
            five_hour,
            weekly,
            compliance_lane,
            compliance_note,
            models,
            quota_groups,
            quota_source,
            quota_status,
            profile_key,
            cache_age_seconds,
            ttl_seconds,
            switch_epoch,
        });
    }

    Json(DoctorUsageResponse {
        providers,
        checked_at: now_iso,
        checked_at_epoch_ms: now_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_codex_five_hour_and_weekly_quota_windows() {
        let now_ms = 1_794_500_000_000;
        let five_h = serde_json::json!({
            "used_percent": 22.0,
            "window_minutes": 300,
            "resets_at": 1_794_600_000
        });
        let w5 = parse_codex_window(&five_h, now_ms).expect("5h window");
        assert!(w5.available);
        assert_eq!(w5.used_percent, Some(22.0));
        assert_eq!(w5.remaining_percent, Some(78.0));
        assert_eq!(w5.window_minutes, Some(300));
        assert!(!w5.reset_passed);

        let past_win = serde_json::json!({
            "used_percent": 100.0,
            "window_minutes": 10080,
            "resets_at": 1_794_400_000
        });
        let wk = parse_codex_window(&past_win, now_ms).expect("weekly window");
        assert!(wk.reset_passed);
        assert_eq!(wk.remaining_percent, Some(0.0));
    }

    #[test]
    fn decodes_safe_jwt_email_claim_only() {
        // header {"alg":"none"}, payload {"email":"dev@cowok.ai"}, sig
        let jwt = [
            "eyJhbGciOiJub25lIn0",
            "eyJlbWFpbCI6ImRldkBjb3dvay5haSJ9",
            "",
        ]
        .join(".");
        assert_eq!(
            email_from_jwt_payload(&jwt).as_deref(),
            Some("dev@cowok.ai")
        );
    }

    #[test]
    fn parses_agy_login_status_signed_in_email() {
        assert_eq!(
            parse_agy_login_status_email("Signed in as luutrudata1188@gmail.com (Google OAuth).")
                .as_deref(),
            Some("luutrudata1188@gmail.com")
        );
        assert_eq!(parse_agy_login_status_email("Not signed in."), None);
    }

    #[test]
    fn parses_live_codex_models_cache_with_efforts() {
        let cache = r#"{
            "models": [
                {
                    "slug": "gpt-5.6-sol",
                    "display_name": "GPT-5.6-Sol",
                    "visibility": "hide",
                    "supported_in_api": true,
                    "priority": 2,
                    "default_reasoning_level": "low",
                    "context_window": 272000,
                    "supported_reasoning_levels": [
                        {"effort": "low"}, {"effort": "medium"}, {"effort": "high"}, {"effort": "xhigh"}, {"effort": "max"}, {"effort": "ultra"}
                    ]
                },
                {
                    "slug": "codex-auto-review",
                    "display_name": "Codex Auto Review",
                    "visibility": "hide",
                    "supported_in_api": true
                },
                {
                    "slug": "gpt-5.6-luna",
                    "display_name": "GPT-5.6-Luna",
                    "visibility": "list",
                    "supported_in_api": true,
                    "priority": 4,
                    "default_reasoning_level": "medium",
                    "context_window": 272000,
                    "supported_reasoning_levels": [
                        {"effort": "low"}, {"effort": "medium"}, {"effort": "high"}, {"effort": "xhigh"}, {"effort": "max"}
                    ]
                }
            ]
        }"#;
        let cfg = "model = \"gpt-5.6-luna\"\nmodel_reasoning_effort = \"high\"\n";
        let parsed = parse_codex_models_cache_json(cache, Some(cfg));
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].id, "codex:gpt-5.6-luna");
        assert!(parsed[0].recommended);
        assert_eq!(parsed[0].default_effort.as_deref(), Some("high"));
        assert_eq!(
            parsed[0].supported_efforts,
            vec!["low", "medium", "high", "xhigh", "max"]
        );
        assert_eq!(
            parsed[1].supported_efforts,
            vec!["low", "medium", "high", "xhigh", "max", "ultra"]
        );
    }

    #[tokio::test]
    async fn handle_get_doctor_usage_returns_clean_payload() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let db_path = tmp.path().join("doctor-usage-test.sqlite");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            &db_path,
            tmp.path(),
        ))
        .expect("open pool");
        let reg = std::sync::Arc::new(spec_registry::SpecRegistry::new(pool));
        let state = DaemonAppState::new(reg, "127.0.0.1".to_string(), 0);
        let principal = FlowPrincipal {
            tenant_id: "default".to_string(),
            user_id: "qa-user".to_string(),
            role: "editor".to_string(),
        };
        let Json(resp) = handle_get_doctor_usage(
            State(state),
            Extension(principal),
            Query(DoctorUsageQuery { refresh: None }),
        )
        .await;
        assert!(resp.checked_at_epoch_ms > 0);
        assert!(resp.providers.iter().any(|p| p.id == "ollama"));
    }

    #[test]
    fn codex_live_discovery_fails_closed_when_dir_empty() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let err = read_codex_live_models_for_paths(
            &tmp.path().join("models_cache.json"),
            &tmp.path().join("config.toml"),
        )
        .expect_err("must fail closed without hardcoded fallback models");
        assert!(err.contains("LIVE_MODEL_DISCOVERY_FAILED(codex)"));
    }

    #[test]
    fn agy_live_parser_marks_first_model_without_hardcoded_names() {
        let stdout = "live-alpha-1\tAlpha One\nlive-beta-2\tBeta Two\n";
        let parsed = parse_agy_models_stdout(stdout);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].id, "agy:live-alpha-1");
        assert!(parsed[0].recommended);
        assert!(!parsed[1].recommended);
        assert_eq!(parsed[0].source.as_deref(), Some("live_cli"));
    }

    #[test]
    fn agy_live_parser_groups_effort_variants_by_base_model() {
        let stdout = "\
gemini-4-neon-high\tGemini 4 Neon (High)\n\
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n\
gemini-4-neon-medium\tGemini 4 Neon (Medium)\n\
gemini-4-neon-low\tGemini 4 Neon (Low)\n\
gemini-4-carbon-medium\tGemini 4 Carbon (Medium)\n\
gemini-4-carbon-high\tGemini 4 Carbon (High)\n\
gemini-4-carbon-low\tGemini 4 Carbon (Low)\n\
gemini-pro-orchestrator-neon\tOrchestrator (Neon)\n";
        let parsed = parse_agy_models_stdout(stdout);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].id, "agy:gemini-4-neon");
        assert_eq!(parsed[0].label, "Gemini 4 Neon");
        assert_eq!(
            parsed[0].supported_efforts,
            vec!["low", "medium", "high", "xhigh"]
        );
        assert_eq!(parsed[0].default_effort.as_deref(), Some("high"));
        assert!(parsed[0].recommended);

        assert_eq!(parsed[1].id, "agy:gemini-4-carbon");
        assert_eq!(parsed[1].label, "Gemini 4 Carbon");
        assert_eq!(parsed[1].supported_efforts, vec!["low", "medium", "high"]);

        assert_eq!(parsed[2].id, "agy:gemini-pro-orchestrator-neon");
        assert_eq!(parsed[2].label, "Orchestrator (Neon)");
    }

    #[test]
    fn gemini_cli_live_parser_marks_recommended_without_hardcoded_names() {
        let stdout = "\
Available Gemini Models:\n\
\n\
auto (Auto)\n\
  Description:   Let Gemini CLI decide the best model for the task: live-pro-x, live-flash-y\n\
\n\
live-flash-y (live-flash-y)\n\
  Context limit: 1,048,576 input tokens\n\
\n\
live-pro-x (live-pro-x)\n";
        let parsed = parse_gemini_cli_models_stdout(stdout);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].id, "gemini:live-flash-y");
        assert!(!parsed[0].recommended);
        assert_eq!(parsed[1].id, "gemini:live-pro-x");
        assert!(parsed[1].recommended);
    }

    #[test]
    fn opencode_live_parser_works_without_hardcoded_names() {
        let stdout = "opencode/alpha-free\nopencode/beta-pro\n";
        let parsed = parse_opencode_models_stdout(stdout);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].id, "opencode:opencode/alpha-free");
        assert!(parsed[0].recommended);
        assert_eq!(parsed[1].id, "opencode:opencode/beta-pro");
        assert!(!parsed[1].recommended);
    }

    #[test]
    fn pi_live_parser_skips_header_and_extracts_provider_model() {
        let stdout = "provider  model       context\ndeepseek  alpha-chat  1M\n";
        let parsed = parse_pi_models_stdout(stdout);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].id, "pi:deepseek/alpha-chat");
        assert!(parsed[0].recommended);
        assert!(parse_pi_models_stdout("No models available\nNo models found\n").is_empty());
    }

    #[test]
    fn ollama_live_parser_skips_header_and_parses_tags() {
        let stdout = "NAME                ID       SIZE\nlocal-model:latest  abc123   4.2 GB\n";
        let parsed = parse_ollama_list_stdout(stdout);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].id, "ollama:local-model:latest");
        assert_eq!(parsed[0].source.as_deref(), Some("local_cli"));
    }
}
