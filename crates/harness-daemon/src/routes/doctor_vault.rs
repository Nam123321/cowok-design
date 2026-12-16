// @story 04.3
// @implements Gate H6 (CLI Doctor 20+ Tools, Live SSRF-Pinned BYOK Probe & 0o600 Encrypted Vault)
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{StatusCode, Uri},
    response::Response,
    Json,
};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::{map_sqlite_error, retry_on_busy};
use uuid::Uuid;

use crate::daemon_auth::FlowPrincipal;
use crate::routes::doctor_usage::{enrich_cli_tool_dto, DoctorModelOptionDto};
use crate::routes::legacy_workbench_v6::{
    check_non_empty_id, check_ssrf_socket_addr, epoch_ms_to_iso, json_err, map_harness_resp,
    run_db, sanitize_credential_ref, validate_ssrf_safe_url,
};
use crate::routes::DaemonAppState;
use crate::vault::VaultStore;

// -----------------------------------------------------------------------------
// 1. Live Provider Key Verification (`POST /api/v1/doctor/verify-key`)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyKeyRequest {
    pub provider_id: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub endpoint_url: String,
    #[serde(default)]
    pub dry_run_format_only: bool,
    #[serde(default)]
    pub persist_in_vault: bool,
    #[serde(default)]
    pub vault_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyKeyResponse {
    pub valid: bool,
    pub status: String,
    pub provider_id: String,
    pub message: String,
    pub credential_ref: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_probed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub discovered_models: Vec<DoctorModelOptionDto>,
}

fn validate_key_syntax(
    provider: &str,
    key: &str,
    endpoint: &str,
) -> Result<&'static str, &'static str> {
    if !key.is_empty() && key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("API key must not contain whitespace or control/CRLF characters");
    }
    match provider {
        "anthropic" | "claude" => {
            if key.starts_with("sk-ant-") && key.len() >= 24 {
                Ok("Anthropic key format valid")
            } else {
                Err("Expected Anthropic key starting with 'sk-ant-' (min 24 chars)")
            }
        }
        "openai" => {
            if key.starts_with("sk-") && key.len() >= 20 {
                Ok("OpenAI key format valid")
            } else {
                Err("Expected OpenAI key starting with 'sk-' (min 20 chars)")
            }
        }
        "gemini" | "google" | "gemini_decision_1" | "google_ai_studio" => {
            if key.len() >= 24 && !key.chars().any(char::is_whitespace) {
                Ok("Gemini key format valid")
            } else {
                Err("Khóa Gemini cần ít nhất 24 ký tự và không chứa khoảng trắng (AIza... hoặc Google API token)")
            }
        }
        "typesafe" | "typesafe_jev" => {
            if key.len() >= 16 && !key.chars().any(char::is_whitespace) {
                Ok("TypeSafe JEV key format valid")
            } else {
                Err("Khóa TypeSafe JEV cần ít nhất 16 ký tự và không chứa khoảng trắng (jev_... hoặc token TypeSafe)")
            }
        }
        "deepseek" => {
            if key.starts_with("sk-") && key.len() >= 18 {
                Ok("DeepSeek key format valid")
            } else {
                Err("Expected DeepSeek key starting with 'sk-'")
            }
        }
        "openrouter" => {
            if key.starts_with("sk-or-") && key.len() >= 20 {
                Ok("OpenRouter key format valid")
            } else {
                Err("Expected OpenRouter key starting with 'sk-or-'")
            }
        }
        "ollama" | "byos" => {
            if provider == "byos" && endpoint.is_empty() {
                Err("Expected valid http://127.0.0.1:<port> or https:// endpointUrl")
            } else {
                Ok("Local/BYOS endpoint format valid")
            }
        }
        "github" | "github_plugins" => {
            if (key.starts_with("ghp_")
                || key.starts_with("github_pat_")
                || key.starts_with("gho_"))
                && key.len() >= 20
            {
                Ok("GitHub PAT format valid")
            } else {
                Err("Expected GitHub token starting with 'ghp_', 'github_pat_', or 'gho_' (min 20 chars)")
            }
        }
        _ => {
            if key.len() >= 16 {
                Ok("Provider key format valid")
            } else {
                Err("API key must be at least 16 characters")
            }
        }
    }
}

/// Resolves an explicitly configured Ollama `/api/tags` endpoint from `configured_endpoint`
/// or `OLLAMA_HOST` ONLY when it passes `validate_ssrf_safe_url` and avoids all prohibited
/// local ports (`PROHIBITED_LOCAL_PORTS`, including `11434`). Never performs unprompted
/// probes to hardcoded `127.0.0.1:11434`.
pub(crate) fn resolve_explicit_ollama_tags_url(
    configured_endpoint: Option<&str>,
) -> Option<String> {
    let raw_env = std::env::var("OLLAMA_HOST").ok();
    let raw = configured_endpoint
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| raw_env.as_deref().map(str::trim).filter(|s| !s.is_empty()))?;

    let with_scheme = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("http://{raw}")
    };
    let trimmed = with_scheme.trim_end_matches('/');
    let candidate = if trimmed.ends_with("/api/tags") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/api/tags")
    };

    let safe_url = validate_ssrf_safe_url(&candidate, true).ok()?;
    let parsed = reqwest::Url::parse(&safe_url).ok()?;
    let port = parsed.port_or_known_default()?;
    if bot_fleet::PROHIBITED_LOCAL_PORTS.contains(&port) {
        return None;
    }
    Some(safe_url)
}

/// Resolves a validated `SocketAddr` for an explicitly configured Ollama endpoint (never probing
/// prohibited local ports such as `11434`).
pub(crate) fn resolve_explicit_ollama_socket_addr(
    configured_endpoint: Option<&str>,
) -> Option<std::net::SocketAddr> {
    let tags_url = resolve_explicit_ollama_tags_url(configured_endpoint)?;
    let parsed = reqwest::Url::parse(&tags_url).ok()?;
    let host = parsed.host_str()?;
    let port = parsed.port_or_known_default()?;
    if bot_fleet::PROHIBITED_LOCAL_PORTS.contains(&port) {
        return None;
    }
    let mut addrs = std::net::ToSocketAddrs::to_socket_addrs(&(host, port)).ok()?;
    addrs.find(|&sa| {
        check_ssrf_socket_addr(sa, true).is_ok()
            && !bot_fleet::PROHIBITED_LOCAL_PORTS.contains(&sa.port())
    })
}

fn canonical_probe_url(provider: &str, custom_endpoint: &str) -> Option<String> {
    if !custom_endpoint.is_empty() {
        let trimmed = custom_endpoint.trim_end_matches('/');
        if provider == "ollama" && !trimmed.ends_with("/api/tags") {
            return Some(format!("{trimmed}/api/tags"));
        }
        if matches!(provider, "openai" | "deepseek" | "openrouter" | "byos")
            && !trimmed.ends_with("/models")
        {
            return Some(format!("{trimmed}/models"));
        }
        return Some(trimmed.to_string());
    }
    match provider {
        "anthropic" | "claude" => Some("https://api.anthropic.com/v1/models".to_string()),
        "openai" => Some("https://api.openai.com/v1/models".to_string()),
        "gemini" | "google" | "gemini_decision_1" | "google_ai_studio" => {
            Some("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100".to_string())
        }
        "typesafe" | "typesafe_jev" => Some("https://api.typesafe.ai/v1/models".to_string()),
        "deepseek" => Some("https://api.deepseek.com/models".to_string()),
        "openrouter" => Some("https://openrouter.ai/api/v1/models".to_string()),
        "github" | "github_plugins" => Some("https://api.github.com/user".to_string()),
        "ollama" => resolve_explicit_ollama_tags_url(None),
        _ => None,
    }
}

fn is_non_chat_model_id(lower: &str) -> bool {
    const EXCLUDE: &[&str] = &[
        "-tts",
        "-image",
        "nano-banana",
        "lyria-",
        "transcribe",
        "embedding",
        "text-embedding",
        "imagen",
        "veo",
        "aqa",
        "whisper",
        "dall-e",
        "moderation",
        "realtime",
        "audio",
        "babbage",
        "davinci",
        "sora",
        "robotics",
        "computer-use",
        "deep-research",
    ];
    EXCLUDE.iter().any(|needle| lower.contains(needle))
}

fn extract_model_numeric_version(lower: &str) -> (u32, u32) {
    for seg in lower.split('-') {
        let trimmed = seg.trim();
        let Some(first_ch) = trimmed.chars().next() else {
            continue;
        };
        if !first_ch.is_ascii_digit() {
            continue;
        }
        // Ignore calendar date segments (e.g., `-05-2026`, `-09-2026`) so date-stamped preview IDs
        // never masquerade as major semver numbers above real Gemini 3.x / 4.x models.
        if !trimmed.contains('.')
            && ((trimmed.len() == 2 && trimmed.starts_with('0'))
                || (trimmed.len() == 4 && trimmed.parse::<u32>().is_ok_and(|y| y >= 2020)))
        {
            continue;
        }
        let mut parts = trimmed.split('.');
        let major = parts
            .next()
            .and_then(|p| p.parse::<u32>().ok())
            .unwrap_or(0);
        let minor = parts
            .next()
            .and_then(|p| {
                let digits: String = p.chars().take_while(|c| c.is_ascii_digit()).collect();
                digits.parse::<u32>().ok()
            })
            .unwrap_or(0);
        if major > 0 || minor > 0 {
            return (major, minor);
        }
    }
    (0, 0)
}

fn gemini_model_sort_key(
    model_id: &str,
) -> (u8, std::cmp::Reverse<u32>, std::cmp::Reverse<u32>, String) {
    let lower = model_id.to_ascii_lowercase();
    let family_rank = if lower.starts_with("gemini-") {
        0
    } else if lower.starts_with("gemma-") {
        1
    } else {
        2
    };
    let (major, minor) = extract_model_numeric_version(&lower);
    (
        family_rank,
        std::cmp::Reverse(major),
        std::cmp::Reverse(minor),
        lower,
    )
}

pub(crate) fn parse_live_models_pages(
    provider: &str,
    page_bodies: &[String],
) -> Vec<DoctorModelOptionDto> {
    let canon = bot_fleet::canonical_provider_id(provider);
    let mut models: Vec<DoctorModelOptionDto> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    match canon.as_str() {
        "gemini" => {
            let mut raw_items: Vec<(String, String, Option<usize>, Option<bool>)> = Vec::new();
            for body_text in page_bodies {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(body_text) else {
                    continue;
                };
                let Some(arr) = json.get("models").and_then(serde_json::Value::as_array) else {
                    continue;
                };
                for item in arr {
                    let methods_ok = item
                        .get("supportedGenerationMethods")
                        .and_then(serde_json::Value::as_array)
                        .is_some_and(|ms| ms.iter().any(|v| v.as_str() == Some("generateContent")));
                    if !methods_ok {
                        continue;
                    }
                    let Some(raw_name) = item.get("name").and_then(serde_json::Value::as_str)
                    else {
                        continue;
                    };
                    let model_id = raw_name.strip_prefix("models/").unwrap_or(raw_name).trim();
                    let lower = model_id.to_ascii_lowercase();
                    if model_id.is_empty()
                        || is_non_chat_model_id(&lower)
                        || !seen_ids.insert(lower.clone())
                    {
                        continue;
                    }
                    let display = item
                        .get("displayName")
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(model_id)
                        .to_string();
                    let ctx = item
                        .get("inputTokenLimit")
                        .and_then(serde_json::Value::as_u64)
                        .map(|n| n as usize);
                    let thinking = item.get("thinking").and_then(serde_json::Value::as_bool);
                    raw_items.push((model_id.to_string(), display, ctx, thinking));
                }
            }
            raw_items.sort_by_key(|(id, _, _, _)| gemini_model_sort_key(id));
            for (idx, (model_id, display, ctx, thinking)) in raw_items.into_iter().enumerate() {
                let (_, supported_efforts, default_effort) =
                    bot_fleet::infer_model_efforts("gemini", &model_id, thinking);
                models.push(DoctorModelOptionDto {
                    id: format!("gemini:{model_id}"),
                    label: display,
                    provider_id: "gemini".to_string(),
                    recommended: idx == 0,
                    context_window: ctx,
                    supported_efforts,
                    default_effort,
                    source: Some("live_api".to_string()),
                });
            }
        }
        "claude" => {
            for body_text in page_bodies {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(body_text) else {
                    continue;
                };
                let Some(arr) = json.get("data").and_then(serde_json::Value::as_array) else {
                    continue;
                };
                for item in arr {
                    let Some(model_id) = item.get("id").and_then(serde_json::Value::as_str) else {
                        continue;
                    };
                    let lower = model_id.to_ascii_lowercase();
                    if model_id.is_empty()
                        || is_non_chat_model_id(&lower)
                        || !seen_ids.insert(lower)
                    {
                        continue;
                    }
                    let display = item
                        .get("display_name")
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(model_id)
                        .to_string();
                    let ctx = item
                        .get("max_input_tokens")
                        .and_then(serde_json::Value::as_u64)
                        .map(|n| n as usize);
                    let thinking_cap = item
                        .get("capabilities")
                        .and_then(|c| c.get("thinking"))
                        .map(|_| true);
                    let (_, supported_efforts, default_effort) =
                        bot_fleet::infer_model_efforts("claude", model_id, thinking_cap);
                    let is_first = models.is_empty();
                    models.push(DoctorModelOptionDto {
                        id: format!("claude:{model_id}"),
                        label: display,
                        provider_id: "claude".to_string(),
                        recommended: is_first,
                        context_window: ctx,
                        supported_efforts,
                        default_effort,
                        source: Some("live_api".to_string()),
                    });
                }
            }
        }
        "byos" => {
            for body_text in page_bodies {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(body_text) else {
                    continue;
                };
                let Some(arr) = json.get("models").and_then(serde_json::Value::as_array) else {
                    continue;
                };
                for item in arr {
                    let Some(name) = item.get("name").and_then(serde_json::Value::as_str) else {
                        continue;
                    };
                    if !seen_ids.insert(name.to_ascii_lowercase()) {
                        continue;
                    }
                    let (_, supported_efforts, default_effort) =
                        bot_fleet::infer_model_efforts("byos", name, None);
                    let is_first = models.is_empty();
                    models.push(DoctorModelOptionDto {
                        id: format!("ollama:{name}"),
                        label: format!("{name} (Local)"),
                        provider_id: "ollama".to_string(),
                        recommended: is_first,
                        context_window: None,
                        supported_efforts,
                        default_effort,
                        source: Some("live_api".to_string()),
                    });
                }
            }
        }
        _ => {
            let mut ids: Vec<(String, String, Option<usize>, Option<bool>)> = Vec::new();
            for body_text in page_bodies {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(body_text) else {
                    continue;
                };
                let Some(arr) = json.get("data").and_then(serde_json::Value::as_array) else {
                    continue;
                };
                for item in arr {
                    let Some(model_id) = item.get("id").and_then(serde_json::Value::as_str) else {
                        continue;
                    };
                    let lower = model_id.to_ascii_lowercase();
                    if model_id.is_empty()
                        || is_non_chat_model_id(&lower)
                        || !seen_ids.insert(lower.clone())
                    {
                        continue;
                    }
                    if canon == "openai"
                        && !(lower.starts_with("gpt-")
                            || lower.starts_with("o1")
                            || lower.starts_with("o3")
                            || lower.starts_with("o4")
                            || lower.starts_with("chatgpt-"))
                    {
                        continue;
                    }
                    let display = item
                        .get("name")
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(model_id)
                        .to_string();
                    let ctx = item
                        .get("context_length")
                        .and_then(serde_json::Value::as_u64)
                        .map(|n| n as usize);
                    let supports_reasoning = item
                        .get("supported_parameters")
                        .and_then(serde_json::Value::as_array)
                        .map(|params| {
                            params.iter().any(|v| {
                                matches!(v.as_str(), Some("reasoning" | "include_reasoning"))
                            })
                        });
                    ids.push((model_id.to_string(), display, ctx, supports_reasoning));
                }
            }
            ids.sort_by(|a, b| b.0.cmp(&a.0));
            for (idx, (model_id, display, ctx, reasoning_hint)) in
                ids.into_iter().take(200).enumerate()
            {
                let (_, supported_efforts, default_effort) =
                    bot_fleet::infer_model_efforts(&canon, &model_id, reasoning_hint);
                models.push(DoctorModelOptionDto {
                    id: format!("{canon}:{model_id}"),
                    label: display,
                    provider_id: canon.clone(),
                    recommended: idx == 0,
                    context_window: ctx,
                    supported_efforts,
                    default_effort,
                    source: Some("live_api".to_string()),
                });
            }
        }
    }
    models
}

pub(crate) async fn resolve_and_pin_ssrf_addr(
    target_url: &str,
) -> Result<(String, SocketAddr), String> {
    resolve_and_pin_ssrf_addr_with_policy(target_url, false).await
}

pub(crate) async fn resolve_and_pin_ssrf_addr_with_policy(
    target_url: &str,
    allow_loopback_policy: bool,
) -> Result<(String, SocketAddr), String> {
    validate_ssrf_safe_url(target_url, allow_loopback_policy)?;
    let uri = target_url
        .parse::<Uri>()
        .map_err(|e| format!("Invalid target URL: {e}"))?;
    let host = uri
        .host()
        .ok_or_else(|| "Target URL missing host".to_string())?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    let default_port = if uri.scheme_str() == Some("https") {
        443
    } else {
        80
    };
    let port = uri.port_u16().unwrap_or(default_port);

    let addrs = tokio::time::timeout(
        Duration::from_millis(1200),
        tokio::net::lookup_host((host.as_str(), port)),
    )
    .await
    .map_err(|_| "DNS lookup timed out (<=1200ms)".to_string())?
    .map_err(|e| format!("DNS lookup failed: {e}"))?;

    let mut pinned: Option<SocketAddr> = None;
    for sa in addrs {
        check_ssrf_socket_addr(sa, allow_loopback_policy)?;
        if pinned.is_none() {
            pinned = Some(sa);
        }
    }
    let chosen = pinned.ok_or_else(|| format!("DNS returned no addresses for '{host}'"))?;
    // Require TLS (https://) whenever BYOK probe sends API keys to any non-loopback address
    if !chosen.ip().is_loopback() && uri.scheme_str() != Some("https") {
        return Err(
            "Non-loopback provider endpointUrl must use https:// to protect secrets in transit"
                .to_string(),
        );
    }
    Ok((host, chosen))
}

const MAX_PROBE_RESPONSE_BYTES: usize = 1024 * 1024;

async fn read_bounded_probe_body(mut resp: reqwest::Response, max_bytes: usize) -> String {
    let mut buf = Vec::with_capacity(max_bytes.min(8_192));
    while let Ok(Some(chunk)) = resp.chunk().await {
        let remaining = max_bytes.saturating_sub(buf.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if take < chunk.len() {
            break;
        }
    }
    String::from_utf8_lossy(&buf).into_owned()
}

fn append_encoded_query_param(base_url: &str, key: &str, value: &str) -> Option<String> {
    let mut parsed = reqwest::Url::parse(base_url).ok()?;
    parsed.query_pairs_mut().append_pair(key, value);
    Some(parsed.to_string())
}

pub(crate) async fn probe_provider_and_discover_models(
    provider: &str,
    api_key: &str,
    custom_endpoint: &str,
) -> (bool, String, String, Option<u16>, Vec<DoctorModelOptionDto>) {
    let Some(target_url) = canonical_probe_url(provider, custom_endpoint) else {
        return (
            false,
            "unsupported_provider".to_string(),
            format!("No probe endpoint for '{provider}'"),
            None,
            Vec::new(),
        );
    };
    probe_provider_upstream(provider, api_key, &target_url).await
}

async fn probe_provider_upstream(
    provider: &str,
    api_key: &str,
    target_url: &str,
) -> (bool, String, String, Option<u16>, Vec<DoctorModelOptionDto>) {
    let allow_loopback = matches!(provider, "ollama" | "byos");
    let (host, pinned_addr) =
        match resolve_and_pin_ssrf_addr_with_policy(target_url, allow_loopback).await {
            Ok(pair) => pair,
            Err(reason) => {
                return (
                    false,
                    "ssrf_or_dns_blocked".to_string(),
                    format!("Upstream probe blocked before connect: {reason}"),
                    None,
                    Vec::new(),
                );
            }
        };

    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .resolve(&host, pinned_addr)
        .timeout(Duration::from_millis(4500))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return (
                false,
                "probe_client_error".to_string(),
                format!("Failed initializing HTTP probe client: {e}"),
                None,
                Vec::new(),
            );
        }
    };

    let mut req = client.get(target_url);
    match provider {
        "anthropic" | "claude" => {
            req = req
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01");
        }
        "gemini" | "google" | "gemini_decision_1" | "google_ai_studio" => {
            req = req.header("x-goog-api-key", api_key);
        }
        "github" | "github_plugins" => {
            if !api_key.is_empty() {
                req = req
                    .bearer_auth(api_key)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "cowok-design-daemon");
            }
        }
        "ollama" => {}
        _ => {
            if !api_key.is_empty() {
                req = req.bearer_auth(api_key);
            }
        }
    }

    match req.send().await {
        Ok(resp) => {
            let code = resp.status().as_u16();
            if resp.status().is_success() {
                let bounded = read_bounded_probe_body(resp, MAX_PROBE_RESPONSE_BYTES).await;
                let mut pages = vec![bounded];

                // Follow provider pagination (`nextPageToken` for Gemini, `has_more` + `last_id` for Anthropic) up to 4 extra pages
                for _ in 0..4 {
                    let next_url_opt = {
                        let last = pages.last().map(String::as_str).unwrap_or("");
                        serde_json::from_str::<serde_json::Value>(last)
                            .ok()
                            .and_then(|v| {
                                if matches!(
                                    provider,
                                    "gemini" | "google" | "gemini_decision_1" | "google_ai_studio"
                                ) {
                                    v.get("nextPageToken")
                                        .and_then(serde_json::Value::as_str)
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                        .and_then(|tok| {
                                            append_encoded_query_param(target_url, "pageToken", tok)
                                        })
                                } else if matches!(provider, "anthropic" | "claude") {
                                    let has_more = v
                                        .get("has_more")
                                        .and_then(serde_json::Value::as_bool)
                                        .unwrap_or(false);
                                    if has_more {
                                        v.get("last_id")
                                            .and_then(serde_json::Value::as_str)
                                            .map(str::trim)
                                            .filter(|s| !s.is_empty())
                                            .and_then(|last_id| {
                                                append_encoded_query_param(
                                                    target_url, "after_id", last_id,
                                                )
                                            })
                                    } else {
                                        None
                                    }
                                } else {
                                    None
                                }
                            })
                    };
                    let Some(next_url) = next_url_opt else {
                        break;
                    };
                    let mut page_req = client.get(&next_url);
                    match provider {
                        "anthropic" | "claude" => {
                            page_req = page_req
                                .header("x-api-key", api_key)
                                .header("anthropic-version", "2023-06-01");
                        }
                        "gemini" | "google" | "gemini_decision_1" | "google_ai_studio" => {
                            page_req = page_req.header("x-goog-api-key", api_key);
                        }
                        _ => break,
                    }
                    let Ok(next_resp) = page_req.send().await else {
                        break;
                    };
                    if !next_resp.status().is_success() {
                        break;
                    }
                    let next_bounded =
                        read_bounded_probe_body(next_resp, MAX_PROBE_RESPONSE_BYTES).await;
                    pages.push(next_bounded);
                }

                let mut discovered = parse_live_models_pages(provider, &pages);
                crate::routes::doctor_usage::enrich_models_with_models_dev(
                    provider,
                    &mut discovered,
                )
                .await;
                let suffix = if discovered.is_empty() {
                    String::new()
                } else {
                    format!(" · {} live models synced", discovered.len())
                };
                (
                    true,
                    "live_verified".to_string(),
                    format!(
                        "Upstream provider '{provider}' authenticated live (HTTP {code}){suffix}"
                    ),
                    Some(code),
                    discovered,
                )
            } else if code == 401 || code == 403 {
                (
                    false,
                    "unauthorized".to_string(),
                    format!("Upstream provider '{provider}' rejected credentials (HTTP {code})"),
                    Some(code),
                    Vec::new(),
                )
            } else if code == 429 {
                (
                    true,
                    "rate_limited".to_string(),
                    format!("Key accepted by '{provider}' gateway but rate-limited (HTTP 429)"),
                    Some(code),
                    Vec::new(),
                )
            } else {
                (
                    false,
                    "upstream_error".to_string(),
                    format!("Upstream provider '{provider}' returned unexpected HTTP {code}"),
                    Some(code),
                    Vec::new(),
                )
            }
        }
        Err(e) => (
            false,
            "upstream_unreachable".to_string(),
            format!("Live probe could not reach '{provider}': {e}"),
            None,
            Vec::new(),
        ),
    }
}

pub async fn handle_verify_provider_key(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Json(req): Json<VerifyKeyRequest>,
) -> Result<Json<VerifyKeyResponse>, Response> {
    let provider = req.provider_id.trim().to_ascii_lowercase();
    let key = req.api_key.trim();
    let endpoint = req.endpoint_url.trim();

    if provider.is_empty() {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "providerId is required",
        ));
    }

    let allow_loopback = matches!(provider.as_str(), "ollama" | "byos");
    if !endpoint.is_empty() {
        if let Err(e) = validate_ssrf_safe_url(endpoint, allow_loopback) {
            return Ok(Json(VerifyKeyResponse {
                valid: false,
                status: "invalid_endpoint".to_string(),
                provider_id: provider,
                message: format!("SSRF validation rejected endpointUrl: {e}"),
                credential_ref: sanitize_credential_ref(key),
                live_probed: Some(false),
                http_status: None,
                discovered_models: Vec::new(),
            }));
        }
        if let Ok(parsed_ep) = endpoint.parse::<Uri>() {
            let h = parsed_ep
                .host()
                .unwrap_or("")
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_ascii_lowercase();
            let is_local = h == "localhost"
                || h.ends_with(".localhost")
                || h.parse::<std::net::IpAddr>()
                    .is_ok_and(|ip| ip.is_loopback());
            if !is_local && parsed_ep.scheme_str() != Some("https") {
                return Ok(Json(VerifyKeyResponse {
                    valid: false,
                    status: "invalid_endpoint".to_string(),
                    provider_id: provider,
                    message: "Non-loopback provider endpointUrl must use https:// to protect API keys in transit".to_string(),
                    credential_ref: sanitize_credential_ref(key),
                    live_probed: Some(false),
                    http_status: None,
                    discovered_models: Vec::new(),
                }));
            }
        }
    }

    let syntax_ok = match validate_key_syntax(&provider, key, endpoint) {
        Ok(msg) => msg,
        Err(err_msg) => {
            let st = if matches!(provider.as_str(), "ollama" | "byos") {
                "invalid_endpoint"
            } else {
                "invalid_key"
            };
            return Ok(Json(VerifyKeyResponse {
                valid: false,
                status: st.to_string(),
                provider_id: provider,
                message: err_msg.to_string(),
                credential_ref: sanitize_credential_ref(key),
                live_probed: Some(false),
                http_status: None,
                discovered_models: Vec::new(),
            }));
        }
    };

    if req.dry_run_format_only {
        if req.persist_in_vault && !key.is_empty() {
            let vm = req
                .vault_mode
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "vault_0600".to_string());
            let _ = handle_upsert_vault_key(
                State(state.clone()),
                Extension(principal.clone()),
                Json(UpsertVaultKeyRequest {
                    provider_id: provider.clone(),
                    api_key: key.to_string(),
                    vault_mode: vm,
                    key_label: None,
                }),
            )
            .await;
        }
        return Ok(Json(VerifyKeyResponse {
            valid: true,
            status: "format_checked".to_string(),
            provider_id: provider,
            message: format!(
                "{syntax_ok} (offline format check only — live upstream probe skipped)"
            ),
            credential_ref: sanitize_credential_ref(key),
            live_probed: Some(false),
            http_status: None,
            discovered_models: Vec::new(),
        }));
    }

    let Some(target_url) = canonical_probe_url(&provider, endpoint) else {
        return Ok(Json(VerifyKeyResponse {
            valid: true,
            status: "format_checked".to_string(),
            provider_id: provider,
            message: format!("{syntax_ok}; no endpointUrl provided for custom provider live probe"),
            credential_ref: sanitize_credential_ref(key),
            live_probed: Some(false),
            http_status: None,
            discovered_models: Vec::new(),
        }));
    };

    let (valid, status, message, http_status, discovered_models) =
        probe_provider_upstream(&provider, key, &target_url).await;

    if valid && req.persist_in_vault && !key.is_empty() {
        let vm = req
            .vault_mode
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "vault_0600".to_string());
        let _ = handle_upsert_vault_key(
            State(state.clone()),
            Extension(principal.clone()),
            Json(UpsertVaultKeyRequest {
                provider_id: provider.clone(),
                api_key: key.to_string(),
                vault_mode: vm,
                key_label: None,
            }),
        )
        .await?;
    }

    if valid && !discovered_models.is_empty() {
        let state_bg = state.clone();
        let tid_bg = principal.tenant_id.clone();
        let pid_bg = provider.clone();
        let models_bg = discovered_models.clone();
        let _ = tokio::task::spawn_blocking(move || {
            crate::routes::models_registry::upsert_discovered_models_for_tenant(
                &state_bg, &tid_bg, &pid_bg, &models_bg,
            );
        })
        .await;
    }

    Ok(Json(VerifyKeyResponse {
        valid,
        status,
        provider_id: provider,
        message,
        credential_ref: sanitize_credential_ref(key),
        live_probed: Some(true),
        http_status,
        discovered_models,
    }))
}

// -----------------------------------------------------------------------------
// 2. CLI Doctor Matrix (`GET /api/v1/doctor/cli-matrix`) — 20 CLIs + Safe Probes
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorMatrixQuery {
    #[serde(default)]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliDoctorToolDto {
    pub id: String,
    pub name: String,
    pub command: String,
    pub category: String,  // "cli" | "ide" | "local"
    pub scan_mode: String, // "passive" | "active"
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub authenticated: bool,
    pub status: String, // "ready" | "not_installed" | "auth_needed" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_reason: Option<String>,
    pub latency_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_group: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<DoctorModelOptionDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorCliMatrixResponse {
    pub tools: Vec<CliDoctorToolDto>,
    pub clis: Vec<CliDoctorToolDto>,
    pub scan_mode: String,
    pub scanned_at: String,
}

#[derive(Clone, Copy)]
pub struct CliTargetDefinition {
    pub id: &'static str,
    pub name: &'static str,
    pub command: &'static str,
    pub category: &'static str,
    pub env_keys: &'static [&'static str],
    pub config_subpaths: &'static [&'static str],
}

pub const SUPPORTED_CLI_DEFINITIONS_PUB: &[CliTargetDefinition] = SUPPORTED_CLI_DEFINITIONS;

const SUPPORTED_CLI_DEFINITIONS: &[CliTargetDefinition] = &[
    CliTargetDefinition {
        id: "claude",
        name: "Claude Code",
        command: "claude",
        category: "cli",
        env_keys: &["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
        config_subpaths: &[".claude/.credentials.json", ".claude.json"],
    },
    CliTargetDefinition {
        id: "codex",
        name: "OpenAI Codex CLI",
        command: "codex",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "CODEX_API_KEY"],
        config_subpaths: &[".codex/auth.json"],
    },
    CliTargetDefinition {
        id: "agy",
        name: "Google Antigravity CLI",
        command: "agy",
        category: "ide",
        env_keys: &["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTIGRAVITY_API_KEY"],
        config_subpaths: &[
            ".gemini/antigravity-cli/jetski_state.pbtxt",
            ".gemini/antigravity/antigravity_state.pbtxt",
            ".gemini/oauth_creds.json",
            ".gemini/google_accounts.json",
        ],
    },
    CliTargetDefinition {
        id: "cursor",
        name: "Grok Build CLI",
        command: "cursor",
        category: "ide",
        env_keys: &["CURSOR_API_KEY", "OPENAI_API_KEY"],
        config_subpaths: &[".cursor/cli-config.json"],
    },
    CliTargetDefinition {
        id: "windsurf",
        name: "Windsurf CLI",
        command: "windsurf",
        category: "ide",
        env_keys: &["WINDSURF_API_KEY", "CODEIUM_API_KEY"],
        config_subpaths: &[".codeium/windsurf/mcp_config.json"],
    },
    CliTargetDefinition {
        id: "trae",
        name: "Trae IDE CLI",
        command: "trae",
        category: "ide",
        env_keys: &["TRAE_API_KEY"],
        config_subpaths: &[".trae/user_config.json"],
    },
    CliTargetDefinition {
        id: "opencode",
        name: "OpenCode CLI",
        command: "opencode",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENCODE_API_KEY"],
        config_subpaths: &[
            ".local/share/opencode/auth.json",
            ".config/opencode/opencode.jsonc",
        ],
    },
    CliTargetDefinition {
        id: "pi",
        name: "Pi Coding Agent",
        command: "pi",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "PI_API_KEY"],
        config_subpaths: &[".pi/agent/auth.json", ".pi/agent/settings.json"],
    },
    CliTargetDefinition {
        id: "omp",
        name: "Oh My Prompt CLI",
        command: "omp",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"],
        config_subpaths: &[".omp/config.json", ".omp/auth.json"],
    },
    CliTargetDefinition {
        id: "ollama",
        name: "Ollama Local LLM",
        command: "ollama",
        category: "local",
        env_keys: &["OLLAMA_API_KEY"],
        config_subpaths: &[".ollama/id_ed25519"],
    },
    CliTargetDefinition {
        id: "aider",
        name: "Aider CLI",
        command: "aider",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".aider.conf.yml"],
    },
    CliTargetDefinition {
        id: "goose",
        name: "Block Goose CLI",
        command: "goose",
        category: "cli",
        env_keys: &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DATABRICKS_HOST"],
        config_subpaths: &[".config/goose/config.yaml", ".config/goose/profiles.yaml"],
    },
    CliTargetDefinition {
        id: "qwen",
        name: "Qwen Code CLI",
        command: "qwen",
        category: "cli",
        env_keys: &["QWEN_API_KEY", "DASHSCOPE_API_KEY", "OPENAI_API_KEY"],
        config_subpaths: &[".qwen/oauth_creds.json", ".qwen/settings.json"],
    },
    CliTargetDefinition {
        id: "cline",
        name: "Cline CLI",
        command: "cline",
        category: "ide",
        env_keys: &["CLINE_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".cline/config.json"],
    },
    CliTargetDefinition {
        id: "roo",
        name: "Roo Code CLI",
        command: "roo",
        category: "ide",
        env_keys: &["ROO_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".roo/config.json"],
    },
    CliTargetDefinition {
        id: "continue",
        name: "Continue Dev CLI",
        command: "cn",
        category: "cli",
        env_keys: &["CONTINUE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"],
        config_subpaths: &[".continue/config.json", ".continue/config.yaml"],
    },
    CliTargetDefinition {
        id: "copilot",
        name: "GitHub Copilot CLI",
        command: "copilot",
        category: "cli",
        env_keys: &["GITHUB_TOKEN", "GH_TOKEN"],
        config_subpaths: &[".config/github-copilot/hosts.json", ".config/gh/hosts.yml"],
    },
    CliTargetDefinition {
        id: "kilo",
        name: "Kilo Code CLI",
        command: "kilo",
        category: "cli",
        env_keys: &["KILOCODE_API_KEY", "OPENROUTER_API_KEY"],
        config_subpaths: &[".kilocode/config.json"],
    },
    CliTargetDefinition {
        id: "amp",
        name: "Sourcegraph Amp CLI",
        command: "amp",
        category: "cli",
        env_keys: &["AMP_API_KEY", "SRC_ACCESS_TOKEN"],
        config_subpaths: &[".config/amp/secrets.json", ".local/share/amp/secrets.json"],
    },
    CliTargetDefinition {
        id: "kiro",
        name: "Kiro CLI",
        command: "kiro-cli",
        category: "ide",
        env_keys: &["AWS_ACCESS_KEY_ID", "KIRO_API_KEY"],
        config_subpaths: &[".kiro/settings.json"],
    },
    CliTargetDefinition {
        id: "vscode",
        name: "VS Code CLI",
        command: "code",
        category: "ide",
        env_keys: &[],
        config_subpaths: &[".vscode/argv.json"],
    },
    CliTargetDefinition {
        id: "gh",
        name: "GitHub CLI",
        command: "gh",
        category: "cli",
        env_keys: &["GITHUB_TOKEN", "GH_TOKEN"],
        config_subpaths: &[".config/gh/hosts.yml"],
    },
];

pub fn resolve_cli_binary_path_pub(cmd: &str) -> Option<std::path::PathBuf> {
    resolve_cli_binary_path(cmd)
}

fn resolve_cli_binary_path(cmd: &str) -> Option<std::path::PathBuf> {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(cmd);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let mut standard_dirs = vec![
        std::path::PathBuf::from("/usr/local/bin"),
        std::path::PathBuf::from("/opt/homebrew/bin"),
        std::path::PathBuf::from("/usr/bin"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        let h = std::path::Path::new(&home);
        standard_dirs.push(h.join(".local/bin"));
        standard_dirs.push(h.join(".antigravity/bin"));
        standard_dirs.push(h.join(".claude/bin"));
        standard_dirs.push(h.join(".npm-global/bin"));
        standard_dirs.push(h.join(".cargo/bin"));
    }
    for dir in standard_dirs {
        let candidate = dir.join(cmd);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub(crate) fn validate_config_file_non_empty_pub(path: &Path) -> bool {
    validate_config_file_non_empty(path)
}

fn validate_config_file_non_empty(path: &Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "{}" || trimmed == "[]" {
        return false;
    }
    if path.file_name().and_then(|n| n.to_str()) == Some(".claude.json")
        && !trimmed.contains("\"oauthAccount\"")
    {
        return false;
    }
    if path.extension().and_then(|e| e.to_str()) == Some("json") {
        match serde_json::from_str::<serde_json::Value>(trimmed) {
            Ok(serde_json::Value::Object(map)) => !map.is_empty(),
            Ok(serde_json::Value::Array(arr)) => !arr.is_empty(),
            _ => false,
        }
    } else {
        trimmed.len() >= 4
    }
}

fn check_cli_passive_auth(def: &CliTargetDefinition) -> (bool, Option<String>) {
    for key in def.env_keys {
        if let Ok(val) = std::env::var(key) {
            if !val.trim().is_empty() {
                return (true, None);
            }
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        let home_path = Path::new(&home);
        for subpath in def.config_subpaths {
            let p = home_path.join(subpath);
            if p.is_file() && validate_config_file_non_empty(&p) {
                return (true, None);
            }
        }
    }

    let default_key = def.env_keys.first().copied().unwrap_or("API_KEY");
    (
        false,
        Some(format!(
            "Missing {default_key} or valid CLI credential config"
        )),
    )
}

async fn check_ollama_live_health() -> (bool, Option<String>, Option<String>) {
    let Some(tags_url) = resolve_explicit_ollama_tags_url(None) else {
        return (
            false,
            Some("Configure OLLAMA_HOST on an allowlisted non-prohibited port to enable live Ollama probes".to_string()),
            None,
        );
    };
    let port_label = reqwest::Url::parse(&tags_url)
        .ok()
        .and_then(|u| u.port_or_known_default())
        .map(|p| format!("daemon:{p}"));
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(350))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(_) => {
            return (false, Some("Ollama client init failed".to_string()), None);
        }
    };
    match client.get(&tags_url).send().await {
        Ok(resp) if resp.status().is_success() => (true, None, port_label),
        Ok(resp) => (
            false,
            Some(format!("Ollama returned HTTP {}", resp.status().as_u16())),
            None,
        ),
        Err(_) => (
            false,
            Some("Configured Ollama daemon endpoint is not reachable".to_string()),
            None,
        ),
    }
}

const MAX_PROBE_CONCURRENCY: usize = 4;
const MAX_PROBE_TIMEOUT_MS: u64 = 1500;
static ACTIVE_PROBE_SEMAPHORE: tokio::sync::Semaphore =
    tokio::sync::Semaphore::const_new(MAX_PROBE_CONCURRENCY);

fn ide_extension_installed(id: &str, config_subpaths: &[&str]) -> bool {
    let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) else {
        return false;
    };
    let prefix = match id {
        "cline" => Some("saoudrizwan.claude-dev"),
        "roo" => Some("rooveterinaryinc.roo-cline"),
        "continue" => Some("continue.continue"),
        _ => None,
    };
    let in_vscode = prefix.is_some_and(|pfx| {
        std::fs::read_dir(home.join(".vscode/extensions"))
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().starts_with(pfx))
    });
    in_vscode || config_subpaths.iter().any(|rel| home.join(rel).is_file())
}

fn spawn_bounded_pipe_drain<R: std::io::Read + Send + 'static>(
    mut reader: R,
) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let mut buf = [0u8; 4096];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            if out.len() < 8192 {
                let take = (8192 - out.len()).min(n);
                out.extend_from_slice(&buf[..take]);
            }
        }
        String::from_utf8_lossy(&out).to_string()
    })
}

fn first_version_line(stdout: &str, stderr: &str) -> Option<String> {
    stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| l.chars().take(64).collect())
}

async fn probe_cli_version_bounded(bin_path: &Path) -> (Option<String>, bool) {
    let Ok(_permit) = ACTIVE_PROBE_SEMAPHORE.acquire().await else {
        return (None, false);
    };
    let bin = bin_path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut cmd = std::process::Command::new(&bin);
        cmd.arg("--version")
            .current_dir(std::env::temp_dir())
            .env("CI", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let Ok(mut child) = cmd.spawn() else {
            return (None, false);
        };
        let pid = child.id();
        let out_drain = child.stdout.take().map(spawn_bounded_pipe_drain);
        let err_drain = child.stderr.take().map(spawn_bounded_pipe_drain);
        let deadline = Instant::now() + Duration::from_millis(MAX_PROBE_TIMEOUT_MS);
        loop {
            match child.try_wait() {
                Ok(Some(_status)) => {
                    let stdout = out_drain.and_then(|h| h.join().ok()).unwrap_or_default();
                    let stderr = err_drain.and_then(|h| h.join().ok()).unwrap_or_default();
                    return (first_version_line(&stdout, &stderr), false);
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        #[cfg(unix)]
                        unsafe {
                            libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
                        }
                        #[cfg(not(unix))]
                        {
                            let _ = child.kill();
                        }
                        let _ = child.wait();
                        if let Some(h) = out_drain {
                            let _ = h.join();
                        }
                        if let Some(h) = err_drain {
                            let _ = h.join();
                        }
                        return (None, true);
                    }
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(_) => return (None, false),
            }
        }
    })
    .await
    .unwrap_or((None, false))
}

async fn evaluate_cli_target(def: CliTargetDefinition, active_probe: bool) -> CliDoctorToolDto {
    let start = Instant::now();
    let scan_mode = if active_probe { "active" } else { "passive" };
    let bin_opt = tokio::task::spawn_blocking(move || resolve_cli_binary_path(def.command))
        .await
        .ok()
        .flatten();

    let Some(bin_path) = bin_opt else {
        if matches!(def.id, "cline" | "roo" | "continue") {
            let has_ext = ide_extension_installed(def.id, def.config_subpaths);
            return enrich_cli_tool_dto(CliDoctorToolDto {
                id: def.id.to_string(),
                name: def.name.to_string(),
                command: def.command.to_string(),
                category: def.category.to_string(),
                scan_mode: scan_mode.to_string(),
                installed: has_ext,
                version: None,
                authenticated: false,
                status: "manual_ide_setup".to_string(),
                auth_reason: Some(
                    "IDE extension requires manual provider setup inside host editor".to_string(),
                ),
                latency_ms: start.elapsed().as_millis() as u64,
                account_label: None,
                provider_group: None,
                models: Vec::new(),
            })
            .await;
        }
        return enrich_cli_tool_dto(CliDoctorToolDto {
            id: def.id.to_string(),
            name: def.name.to_string(),
            command: def.command.to_string(),
            category: def.category.to_string(),
            scan_mode: scan_mode.to_string(),
            installed: false,
            version: None,
            authenticated: false,
            status: "not_installed".to_string(),
            auth_reason: Some(format!("Command '{}' not found in PATH", def.command)),
            latency_ms: start.elapsed().as_millis() as u64,
            account_label: None,
            provider_group: None,
            models: Vec::new(),
        })
        .await;
    };

    let (mut authenticated, mut auth_reason, passive_hint) = if def.id == "ollama" {
        check_ollama_live_health().await
    } else {
        let (ok, reason) = check_cli_passive_auth(&def);
        (ok, reason, None)
    };

    let (version, timed_out) = if active_probe {
        let (v, to) = probe_cli_version_bounded(&bin_path).await;
        (v.or(passive_hint), to)
    } else {
        (passive_hint, false)
    };

    let status = if timed_out {
        authenticated = false;
        auth_reason = Some("Active probe exceeded 1500ms PGID budget".to_string());
        "timeout".to_string()
    } else if authenticated {
        "ready".to_string()
    } else if matches!(def.id, "cline" | "roo" | "continue")
        && ide_extension_installed(def.id, def.config_subpaths)
    {
        auth_reason =
            Some("IDE extension requires manual provider setup inside host editor".to_string());
        "manual_ide_setup".to_string()
    } else {
        "auth_needed".to_string()
    };

    enrich_cli_tool_dto(CliDoctorToolDto {
        id: def.id.to_string(),
        name: def.name.to_string(),
        command: def.command.to_string(),
        category: def.category.to_string(),
        scan_mode: scan_mode.to_string(),
        installed: true,
        version,
        authenticated,
        status,
        auth_reason,
        latency_ms: start.elapsed().as_millis() as u64,
        account_label: None,
        provider_group: None,
        models: Vec::new(),
    })
    .await
}

pub async fn handle_get_doctor_cli_matrix(
    Extension(_principal): Extension<FlowPrincipal>,
    Query(query): Query<DoctorMatrixQuery>,
) -> Result<Json<DoctorCliMatrixResponse>, Response> {
    let active_probe = matches!(
        query.mode.as_deref().map(str::trim),
        Some("active") | Some("ACTIVE")
    );
    let futs: Vec<_> = SUPPORTED_CLI_DEFINITIONS
        .iter()
        .copied()
        .map(|def| evaluate_cli_target(def, active_probe))
        .collect();
    let tools = futures_util::future::join_all(futs).await;

    Ok(Json(DoctorCliMatrixResponse {
        clis: tools.clone(),
        tools,
        scan_mode: if active_probe {
            "active".to_string()
        } else {
            "passive".to_string()
        },
        scanned_at: Utc::now().to_rfc3339(),
    }))
}

// -----------------------------------------------------------------------------
// 3. Explicit Per-CLI Auth & Version Probe (`POST /api/v1/doctor/probe-cli`)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeCliToolRequest {
    #[serde(default)]
    pub tool_id: String,
    #[serde(default)]
    pub cli_id: String,
}

pub async fn handle_probe_cli_tool(
    Extension(_principal): Extension<FlowPrincipal>,
    Json(req): Json<ProbeCliToolRequest>,
) -> Result<Json<CliDoctorToolDto>, Response> {
    let target_id = if !req.tool_id.is_empty() {
        req.tool_id.trim().to_ascii_lowercase()
    } else {
        req.cli_id.trim().to_ascii_lowercase()
    };

    if target_id.is_empty() {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "toolId or cliId is required",
        ));
    }

    let found = SUPPORTED_CLI_DEFINITIONS
        .iter()
        .copied()
        .find(|d| d.id == target_id || d.command == target_id);

    match found {
        Some(def) => Ok(Json(evaluate_cli_target(def, true).await)),
        None => Err(json_err(
            StatusCode::NOT_FOUND,
            "CLI_NOT_FOUND",
            format!("CLI tool '{target_id}' is not in supported doctor registry"),
        )),
    }
}

// -----------------------------------------------------------------------------
// 4. Encrypted 0o600 Vault Keys & Custody Settings
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultKeyDto {
    pub id: String,
    pub provider_id: String,
    pub key_hint: String,
    pub vault_ref: String,
    pub vault_mode: String,
    pub status: String,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateVaultKeyStatusRequest {
    pub enabled: bool,
    #[serde(default)]
    pub exclusive: Option<bool>,
}

fn is_vault_key_status_enabled(status: &str) -> bool {
    !matches!(
        status.trim().to_ascii_lowercase().as_str(),
        "inactive" | "disabled" | "unconfigured"
    )
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertVaultKeyRequest {
    pub provider_id: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_vault_mode")]
    pub vault_mode: String,
    #[serde(default)]
    pub key_label: Option<String>,
}

fn sanitize_vault_key_label_slug(raw: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
        if slug.len() >= 32 {
            break;
        }
    }
    slug.trim_matches(|c| c == '-' || c == '_').to_string()
}

fn build_storage_provider_id(raw_pid: &str, key_label: Option<&str>) -> String {
    let lower = raw_pid.trim().to_ascii_lowercase();
    if let Some((base, lbl)) = lower.split_once("::") {
        let canon_base = bot_fleet::canonical_provider_id(base);
        let slug = sanitize_vault_key_label_slug(lbl);
        return if slug.is_empty() {
            canon_base
        } else {
            format!("{canon_base}::{slug}")
        };
    }
    if let Some(lbl) = key_label {
        let slug = sanitize_vault_key_label_slug(lbl);
        if !slug.is_empty() {
            let canon_base = bot_fleet::canonical_provider_id(&lower);
            return format!("{canon_base}::{slug}");
        }
    }
    lower
}

fn vault_key_family(provider_id: &str) -> String {
    let base = provider_id
        .trim()
        .to_ascii_lowercase()
        .split("::")
        .next()
        .unwrap_or("")
        .to_string();
    if matches!(
        base.as_str(),
        "gemini_decision_1" | "gemini-decision-1" | "google_ai_studio"
    ) {
        "gemini_decision_1".to_string()
    } else if matches!(base.as_str(), "typesafe" | "typesafe_jev") {
        "typesafe_jev".to_string()
    } else {
        bot_fleet::canonical_provider_id(&base)
    }
}

fn deactivate_sibling_vault_keys(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    keep_row_id: &str,
    family_provider: &str,
    now_ms: i64,
) -> Result<(), rusqlite::Error> {
    let mut sibling_ids = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT id, provider_id FROM agent_settings
             WHERE tenant_id = ?1 AND project_id IS NULL AND id != ?2 AND credential_ref != ''",
        )?;
        let rows = stmt.query_map(params![tenant_id, keep_row_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (id, pid) = row?;
            if vault_key_family(&pid) == family_provider {
                sibling_ids.push(id);
            }
        }
    }
    for sib_id in sibling_ids {
        tx.execute(
            "UPDATE agent_settings SET status = 'inactive', updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3",
            params![now_ms, sib_id, tenant_id],
        )?;
    }
    Ok(())
}

fn default_vault_mode() -> String {
    "keychain".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteVaultKeyResponse {
    pub deleted: bool,
    pub id: String,
}

struct DiscoveredVaultSecret {
    raw_provider: String,
    canonical_provider: String,
    key_hint: String,
    vault_mode: &'static str,
}

fn push_discovered_vault_entry(
    out: &mut Vec<DiscoveredVaultSecret>,
    seen_raw: &mut std::collections::HashSet<String>,
    raw_provider: &str,
    secret_val: &str,
    vault_mode: &'static str,
) {
    let trimmed_secret = secret_val.trim();
    if trimmed_secret.is_empty() || raw_provider.contains("::") {
        return;
    }
    let storage_key = crate::routes::bot_fleet::credential_storage_key(raw_provider);
    let canon = bot_fleet::canonical_provider_id(&storage_key);
    if !bot_fleet::CANONICAL_BYOK_PROVIDERS.contains(&canon.as_str()) {
        return;
    }
    let dedup_key = format!("{vault_mode}:{}", raw_provider.trim().to_ascii_lowercase());
    if seen_raw.insert(dedup_key) {
        out.push(DiscoveredVaultSecret {
            raw_provider: raw_provider.trim().to_ascii_lowercase(),
            canonical_provider: storage_key,
            key_hint: sanitize_credential_ref(trimmed_secret),
            vault_mode,
        });
    }
}

fn collect_tenant_vault_byok_entries(
    state: &DaemonAppState,
    tenant_id: &str,
) -> Vec<DiscoveredVaultSecret> {
    let ws_root = state.registry.pool().workspace_root();
    let store = VaultStore::from_workspace_root(ws_root);
    let scoped_prefix = format!("tenant::{}::", tenant_id.trim());
    let mut out = Vec::new();
    let mut seen_raw = std::collections::HashSet::new();

    if let Ok(secrets) = store.unseal_secrets(None) {
        for (raw_key, secret_val) in secrets {
            let provider_opt = if let Some(rest) = raw_key.strip_prefix(&scoped_prefix) {
                Some(rest.to_string())
            } else if tenant_id.trim() == "local-default" && !raw_key.starts_with("tenant::") {
                Some(raw_key)
            } else {
                None
            };
            if let Some(raw_provider) = provider_opt {
                push_discovered_vault_entry(
                    &mut out,
                    &mut seen_raw,
                    &raw_provider,
                    &secret_val,
                    "vault_0600",
                );
            }
        }
    }

    for (raw_provider, secret_val) in state.ram_vault.list_tenant_secrets(tenant_id) {
        push_discovered_vault_entry(
            &mut out,
            &mut seen_raw,
            &raw_provider,
            &secret_val,
            "ram_only",
        );
    }

    out
}

pub async fn handle_list_vault_keys(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
) -> Result<Json<Vec<VaultKeyDto>>, Response> {
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();
    let (mut rows, status_by_canon) = run_db(move || {
        let conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, provider_id, credential_ref, vault_mode, status, created_at, updated_at
                 FROM agent_settings
                 WHERE tenant_id = ?1
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| map_harness_resp(map_sqlite_error(e, "prep_vault_keys"), "list"))?;

        let raw_items = stmt
            .query_map(params![tid], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })
            .map_err(|e| map_harness_resp(map_sqlite_error(e, "query_vault_keys"), "list"))?;

        let mut out = Vec::new();
        let mut status_map: std::collections::HashMap<String, (String, i64, i64)> =
            std::collections::HashMap::new();
        for item in raw_items {
            let (id, provider_id, key_hint, vault_mode, status, created_ms, updated_ms) =
                item.map_err(|e| map_harness_resp(map_sqlite_error(e, "row"), "list"))?;
            let canon = crate::routes::bot_fleet::credential_storage_key(&provider_id);
            status_map
                .entry(canon)
                .or_insert_with(|| (status.clone(), created_ms, updated_ms));
            if !key_hint.trim().is_empty() {
                let enabled = is_vault_key_status_enabled(&status);
                out.push(VaultKeyDto {
                    id,
                    vault_ref: format!("vault://{vault_mode}/{provider_id}"),
                    provider_id,
                    key_hint,
                    vault_mode,
                    status,
                    enabled,
                    created_at: epoch_ms_to_iso(created_ms),
                    updated_at: epoch_ms_to_iso(updated_ms),
                });
            }
        }
        Ok((out, status_map))
    })
    .await?;

    let mut seen_canons: std::collections::HashSet<String> = rows
        .iter()
        .map(|r| crate::routes::bot_fleet::credential_storage_key(&r.provider_id))
        .collect();
    let now_iso = Utc::now().to_rfc3339();
    for entry in collect_tenant_vault_byok_entries(&state, &principal.tenant_id) {
        if !seen_canons.insert(entry.canonical_provider.clone()) {
            continue;
        }
        let (status, created_at, updated_at) = status_by_canon
            .get(&entry.canonical_provider)
            .map(|(st, c_ms, u_ms)| (st.clone(), epoch_ms_to_iso(*c_ms), epoch_ms_to_iso(*u_ms)))
            .unwrap_or_else(|| ("configured".to_string(), now_iso.clone(), now_iso.clone()));
        let enabled = is_vault_key_status_enabled(&status);
        rows.push(VaultKeyDto {
            id: format!("vault-{}", entry.canonical_provider),
            vault_ref: format!("vault://{}/{}", entry.vault_mode, entry.canonical_provider),
            provider_id: entry.canonical_provider,
            key_hint: entry.key_hint,
            vault_mode: entry.vault_mode.to_string(),
            status,
            enabled,
            created_at,
            updated_at,
        });
    }

    Ok(Json(rows))
}

pub async fn handle_upsert_vault_key(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Json(req): Json<UpsertVaultKeyRequest>,
) -> Result<Json<VaultKeyDto>, Response> {
    let raw_pid = check_non_empty_id(&req.provider_id, "providerId")?;
    let provider_id = build_storage_provider_id(&raw_pid, req.key_label.as_deref());
    let api_key_trimmed = req.api_key.trim().to_string();
    if api_key_trimmed.is_empty() {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "apiKey is required to store in vault",
        ));
    }
    let vault_mode = req.vault_mode.trim().to_string();
    if !matches!(
        vault_mode.as_str(),
        "keychain" | "vault_0600" | "ram_only" | "ephemeral"
    ) {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Invalid vaultMode",
        ));
    }

    let store = VaultStore::from_workspace_root(state.registry.pool().workspace_root());
    if vault_mode == "ephemeral" && store.is_vault_writable() {
        return Err(json_err(
            StatusCode::CONFLICT,
            "VAULT_DOWNGRADE_FORBIDDEN",
            "Cannot downgrade credential custody to ephemeral when encrypted 0o600 vault is writable",
        ));
    }

    let pool = state.registry.pool().clone();
    let tenant_id_for_clear = principal.tenant_id.clone();
    let provider_id_for_clear = provider_id.clone();
    let safe_cred = sanitize_credential_ref(&api_key_trimmed);
    let expected_vault_ref = if matches!(vault_mode.as_str(), "keychain" | "vault_0600") {
        format!("vault://vault_0600/{}/{}", principal.tenant_id, provider_id)
    } else if vault_mode == "ram_only" {
        format!("vault://ram_only/{provider_id}")
    } else {
        format!("vault://ephemeral/{provider_id}")
    };

    let vault_mode_db = vault_mode.clone();
    let saved = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        let new_id = Uuid::new_v4().to_string();

        let dto = retry_on_busy("upsert_vault_key", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM agent_settings WHERE tenant_id = ?1 AND provider_id = ?2 AND project_id IS NULL",
                    params![principal.tenant_id, provider_id],
                    |r| r.get(0),
                )
                .optional()?;

            let final_id = if let Some(ex_id) = existing {
                tx.execute(
                    "UPDATE agent_settings
                     SET credential_ref = ?1, vault_mode = ?2, status = 'configured', updated_at = ?3
                     WHERE id = ?4",
                    params![safe_cred, vault_mode_db, now_ms, ex_id],
                )?;
                ex_id
            } else {
                let default_model_id = if matches!(provider_id.as_str(), "typesafe" | "typesafe_jev") {
                    "typesafe-jev-v1".to_string()
                } else if matches!(
                    provider_id.as_str(),
                    "gemini_decision_1" | "gemini-decision-1" | "google_ai_studio"
                ) {
                    "gemini-decision-1".to_string()
                } else {
                    bot_fleet::default_model_for_provider(&provider_id).to_string()
                };
                tx.execute(
                    "INSERT INTO agent_settings (
                        id, tenant_id, project_id, provider_id, model_id, endpoint_url,
                        credential_ref, is_default, status, permission_mode, vault_mode,
                        onboarding_done, created_at, updated_at
                     ) VALUES (?1, ?2, NULL, ?3, ?4, '', ?5, 0, 'configured', 'ask-every-time', ?6, 1, ?7, ?7)",
                    params![
                        new_id,
                        principal.tenant_id,
                        provider_id,
                        default_model_id,
                        safe_cred,
                        vault_mode_db,
                        now_ms
                    ],
                )?;
                new_id.clone()
            };

            let row = tx.query_row(
                "SELECT id, provider_id, credential_ref, vault_mode, status, created_at, updated_at
                 FROM agent_settings WHERE id = ?1",
                params![final_id],
                |r| {
                    let pid: String = r.get(1)?;
                    let vm: String = r.get(3)?;
                    let status: String = r.get(4)?;
                    let enabled = is_vault_key_status_enabled(&status);
                    Ok(VaultKeyDto {
                        id: r.get(0)?,
                        provider_id: pid,
                        key_hint: r.get(2)?,
                        vault_ref: expected_vault_ref.clone(),
                        vault_mode: vm,
                        status,
                        enabled,
                        created_at: epoch_ms_to_iso(r.get(5)?),
                        updated_at: epoch_ms_to_iso(r.get(6)?),
                    })
                },
            )?;
            tx.commit()?;
            Ok::<VaultKeyDto, rusqlite::Error>(row)
        })
        .map_err(|e| map_harness_resp(e, "upsert_vault_key"))?;

        Ok(dto)
    })
    .await?;

    if matches!(vault_mode.as_str(), "keychain" | "vault_0600") {
        let store_clone = store.clone();
        let tid_clone = tenant_id_for_clear.clone();
        let pid_clone = provider_id_for_clear.clone();
        let key_clone = api_key_trimmed.clone();
        if let Err(err) = tokio::task::spawn_blocking(move || {
            store_clone.upsert_secret_scoped(&tid_clone, &pid_clone, &key_clone, None)
        })
        .await
        .map_err(|e| json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", e.to_string()))?
        {
            let pool_rb = state.registry.pool().clone();
            let row_id = saved.id.clone();
            let _ = run_db(move || {
                if let Ok(conn) = pool_rb.connection() {
                    let _ = conn.execute(
                        "UPDATE agent_settings SET credential_ref = '', status = 'unconfigured' WHERE id = ?1",
                        params![row_id],
                    );
                }
                Ok(())
            })
            .await;
            return Err(json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", err));
        }
        state
            .ram_vault
            .remove(&tenant_id_for_clear, &provider_id_for_clear);
    } else if vault_mode == "ram_only" {
        state.ram_vault.upsert(
            &tenant_id_for_clear,
            &provider_id_for_clear,
            &api_key_trimmed,
        );
    } else {
        state
            .ram_vault
            .remove(&tenant_id_for_clear, &provider_id_for_clear);
    }

    if matches!(provider_id_for_clear.as_str(), "github" | "github_plugins") {
        let pool_clear = state.registry.pool().clone();
        let tid_clear = tenant_id_for_clear.clone();
        let sse_clear = state.sse_tx.clone();
        let _ = run_db(move || {
            let cleared = spec_registry::plugin_store::clear_auth_required_schedules_for_tenant(
                &pool_clear,
                &tid_clear,
                Utc::now().timestamp_millis(),
            )
            .map_err(|e| map_harness_resp(e, "clear_auth_required_schedules"))?;
            if cleared > 0 {
                if let Ok(conn) = pool_clear.connection() {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT DISTINCT project_id FROM plugin_cron_schedules WHERE tenant_id = ?1",
                    ) {
                        if let Ok(rows) = stmt.query_map(rusqlite::params![&tid_clear], |r| r.get::<_, String>(0)) {
                            for pid in rows.flatten() {
                                let _ = sse_clear.send(pid);
                            }
                        }
                    }
                }
            }
            Ok(())
        })
        .await;
    }

    crate::routes::doctor_usage::invalidate_cached_live_models(
        &tenant_id_for_clear,
        &bot_fleet::canonical_provider_id(&provider_id_for_clear),
    );
    Ok(Json(saved))
}

pub async fn handle_delete_vault_key(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    AxumPath(key_id): AxumPath<String>,
) -> Result<Json<DeleteVaultKeyResponse>, Response> {
    let pool = state.registry.pool().clone();
    let store = VaultStore::from_workspace_root(pool.workspace_root());
    let key_lookup = check_non_empty_id(&key_id, "keyId")?;
    let stripped_lookup = key_lookup
        .strip_prefix("vault-")
        .unwrap_or(&key_lookup)
        .trim()
        .to_ascii_lowercase();
    let target_canon = crate::routes::bot_fleet::credential_storage_key(&stripped_lookup);
    let vault_matches: Vec<DiscoveredVaultSecret> =
        collect_tenant_vault_byok_entries(&state, &principal.tenant_id)
            .into_iter()
            .filter(|entry| {
                entry.canonical_provider == target_canon || entry.raw_provider == stripped_lookup
            })
            .collect();

    let tenant_for_db = principal.tenant_id.clone();
    let key_lookup_db = key_lookup.clone();
    let stripped_db = stripped_lookup.clone();
    let target_canon_db = target_canon.clone();
    let (cnt, orphaned_providers) = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        let (cnt, orphaned) = retry_on_busy("delete_vault_key", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let mut providers = Vec::new();
            {
                let mut stmt = tx.prepare(
                    "SELECT DISTINCT provider_id FROM agent_settings
                     WHERE tenant_id = ?1 AND (id = ?2 OR provider_id = ?2 OR provider_id = ?3 OR provider_id = ?4)",
                )?;
                let rows = stmt.query_map(
                    params![tenant_for_db, key_lookup_db, stripped_db, target_canon_db],
                    |r| r.get::<_, String>(0),
                )?;
                for row_res in rows {
                    providers.push(row_res?);
                }
            }
            let c = tx.execute(
                "UPDATE agent_settings SET credential_ref = '', status = 'unconfigured', updated_at = ?5
                 WHERE tenant_id = ?1 AND (id = ?2 OR provider_id = ?2 OR provider_id = ?3 OR provider_id = ?4)",
                params![tenant_for_db, key_lookup_db, stripped_db, target_canon_db, now_ms],
            )?;
            let mut to_purge = Vec::new();
            for pid in providers {
                let remaining: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM agent_settings WHERE tenant_id = ?1 AND provider_id = ?2 AND credential_ref != ''",
                    params![tenant_for_db, pid],
                    |r| r.get(0),
                )?;
                if remaining == 0 {
                    to_purge.push(pid);
                }
            }
            tx.commit()?;
            Ok::<(usize, Vec<String>), rusqlite::Error>((c, to_purge))
        })
        .map_err(|e| map_harness_resp(e, "delete_vault_key"))?;
        Ok((cnt, orphaned))
    })
    .await?;

    if cnt == 0 && vault_matches.is_empty() {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "KEY_NOT_FOUND",
            format!("Vault key '{key_id}' was not found"),
        ));
    }

    let mut purge_set: std::collections::BTreeSet<String> =
        orphaned_providers.into_iter().collect();
    for entry in vault_matches {
        purge_set.insert(entry.raw_provider);
        purge_set.insert(entry.canonical_provider);
    }
    purge_set.insert(stripped_lookup);
    purge_set.insert(target_canon);

    for pid in &purge_set {
        state.ram_vault.remove(&principal.tenant_id, pid);
        crate::routes::doctor_usage::invalidate_cached_live_models(&principal.tenant_id, pid);
    }
    let store_clone = store.clone();
    let tenant_for_vault = principal.tenant_id.clone();
    let purge_vec: Vec<String> = purge_set.into_iter().collect();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        for pid in purge_vec {
            store_clone.delete_secret_scoped(&tenant_for_vault, &pid, None)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", e.to_string()))?
    .map_err(|e| json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", e))?;

    Ok(Json(DeleteVaultKeyResponse {
        deleted: true,
        id: key_id,
    }))
}

pub async fn handle_update_vault_key_status(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    AxumPath(key_id): AxumPath<String>,
    Json(req): Json<UpdateVaultKeyStatusRequest>,
) -> Result<Json<VaultKeyDto>, Response> {
    let key_lookup = check_non_empty_id(&key_id, "keyId")?;
    let stripped_lookup = key_lookup
        .strip_prefix("vault-")
        .unwrap_or(&key_lookup)
        .trim()
        .to_ascii_lowercase();
    let target_canon = crate::routes::bot_fleet::credential_storage_key(&stripped_lookup);
    let fallback_vault = collect_tenant_vault_byok_entries(&state, &principal.tenant_id)
        .into_iter()
        .find(|entry| {
            entry.canonical_provider == target_canon || entry.raw_provider == stripped_lookup
        });

    let next_status = if req.enabled {
        "configured"
    } else {
        "inactive"
    }
    .to_string();
    let exclusive_switch = req.enabled && req.exclusive.unwrap_or(false);
    let pool = state.registry.pool().clone();
    let tenant_for_db = principal.tenant_id.clone();

    let updated = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        let dto = retry_on_busy("update_vault_key_status", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let changed = tx.execute(
                "UPDATE agent_settings
                 SET status = ?1, updated_at = ?2
                 WHERE tenant_id = ?3 AND (id = ?4 OR provider_id = ?4) AND credential_ref != ''",
                params![next_status, now_ms, tenant_for_db, key_lookup],
            )?;
            let row_opt = if changed == 0 {
                let Some(ref discovered) = fallback_vault else {
                    return Ok::<Option<VaultKeyDto>, rusqlite::Error>(None);
                };
                let existing_id: Option<String> = tx
                    .query_row(
                        "SELECT id FROM agent_settings
                         WHERE tenant_id = ?1 AND (provider_id = ?2 OR provider_id = ?3) AND project_id IS NULL
                         ORDER BY updated_at DESC LIMIT 1",
                        params![tenant_for_db, discovered.canonical_provider, discovered.raw_provider],
                        |r| r.get(0),
                    )
                    .optional()?;
                let row_id = if let Some(ex_id) = existing_id {
                    tx.execute(
                        "UPDATE agent_settings
                         SET provider_id = ?1, credential_ref = ?2, vault_mode = ?3, status = ?4, updated_at = ?5
                         WHERE id = ?6",
                        params![
                            discovered.canonical_provider,
                            discovered.key_hint,
                            discovered.vault_mode,
                            next_status,
                            now_ms,
                            ex_id
                        ],
                    )?;
                    ex_id
                } else {
                    let new_id = Uuid::new_v4().to_string();
                    let default_model =
                        bot_fleet::default_model_for_provider(&discovered.canonical_provider);
                    tx.execute(
                        "INSERT INTO agent_settings (
                            id, tenant_id, project_id, provider_id, model_id, endpoint_url,
                            credential_ref, is_default, status, permission_mode, vault_mode,
                            onboarding_done, created_at, updated_at
                         ) VALUES (?1, ?2, NULL, ?3, ?4, '', ?5, 0, ?6, 'ask-every-time', ?7, 1, ?8, ?8)",
                        params![
                            new_id,
                            tenant_for_db,
                            discovered.canonical_provider,
                            default_model,
                            discovered.key_hint,
                            next_status,
                            discovered.vault_mode,
                            now_ms
                        ],
                    )?;
                    new_id
                };
                tx.query_row(
                    "SELECT id, provider_id, credential_ref, vault_mode, status, created_at, updated_at
                     FROM agent_settings WHERE id = ?1",
                    params![row_id],
                    |r| {
                        let pid: String = r.get(1)?;
                        let vm: String = r.get(3)?;
                        let st: String = r.get(4)?;
                        Ok(VaultKeyDto {
                            id: r.get(0)?,
                            vault_ref: format!("vault://{vm}/{pid}"),
                            provider_id: pid,
                            key_hint: r.get(2)?,
                            vault_mode: vm,
                            enabled: is_vault_key_status_enabled(&st),
                            status: st,
                            created_at: epoch_ms_to_iso(r.get(5)?),
                            updated_at: epoch_ms_to_iso(r.get(6)?),
                        })
                    },
                )
                .optional()?
            } else {
                tx.query_row(
                    "SELECT id, provider_id, credential_ref, vault_mode, status, created_at, updated_at
                     FROM agent_settings
                     WHERE tenant_id = ?1 AND (id = ?2 OR provider_id = ?2) AND credential_ref != ''
                     ORDER BY updated_at DESC LIMIT 1",
                    params![tenant_for_db, key_lookup],
                    |r| {
                        let pid: String = r.get(1)?;
                        let vm: String = r.get(3)?;
                        let st: String = r.get(4)?;
                        Ok(VaultKeyDto {
                            id: r.get(0)?,
                            vault_ref: format!("vault://{vm}/{pid}"),
                            provider_id: pid,
                            key_hint: r.get(2)?,
                            vault_mode: vm,
                            enabled: is_vault_key_status_enabled(&st),
                            status: st,
                            created_at: epoch_ms_to_iso(r.get(5)?),
                            updated_at: epoch_ms_to_iso(r.get(6)?),
                        })
                    },
                )
                .optional()?
            };
            if let Some(ref target_row) = row_opt {
                if exclusive_switch {
                    let family = vault_key_family(&target_row.provider_id);
                    deactivate_sibling_vault_keys(&tx, &tenant_for_db, &target_row.id, &family, now_ms)?;
                }
            }
            tx.commit()?;
            Ok(row_opt)
        })
        .map_err(|e| map_harness_resp(e, "update_vault_key_status"))?;
        Ok(dto)
    })
    .await?;

    let Some(dto) = updated else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "KEY_NOT_FOUND",
            format!("Vault key '{key_id}' was not found"),
        ));
    };

    let canon_invalidate = bot_fleet::canonical_provider_id(&dto.provider_id);
    crate::routes::doctor_usage::invalidate_cached_live_models(
        &principal.tenant_id,
        &dto.provider_id,
    );
    crate::routes::doctor_usage::invalidate_cached_live_models(
        &principal.tenant_id,
        &canon_invalidate,
    );
    Ok(Json(dto))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateVaultSettingsRequest {
    pub vault_mode: String,
    #[serde(default)]
    pub master_passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateVaultSettingsResponse {
    pub vault_mode: String,
    pub vault_writable: bool,
    pub encrypted_vault_present: bool,
    pub updated_at: String,
}

pub async fn handle_update_vault_settings(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Json(req): Json<UpdateVaultSettingsRequest>,
) -> Result<Json<UpdateVaultSettingsResponse>, Response> {
    let vault_mode = req.vault_mode.trim().to_string();
    if !matches!(
        vault_mode.as_str(),
        "keychain" | "vault_0600" | "ram_only" | "ephemeral"
    ) {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Invalid vaultMode",
        ));
    }

    let store = VaultStore::from_workspace_root(state.registry.pool().workspace_root());
    let writable = store.is_vault_writable();
    if vault_mode == "ephemeral" && writable {
        return Err(json_err(
            StatusCode::CONFLICT,
            "VAULT_DOWNGRADE_FORBIDDEN",
            "Cannot downgrade credential custody to ephemeral when encrypted 0o600 vault is writable",
        ));
    }

    if vault_mode == "vault_0600" && !store.vault_path().exists() {
        let store_clone = store.clone();
        let pass_opt = req.master_passphrase.clone();
        tokio::task::spawn_blocking(move || {
            store_clone.seal_secrets(&BTreeMap::new(), pass_opt.as_deref())
        })
        .await
        .map_err(|e| json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", e.to_string()))?
        .map_err(|e| json_err(StatusCode::INTERNAL_SERVER_ERROR, "VAULT_IO", e))?;
    }

    let tenant_for_settings = principal.tenant_id.clone();
    let vm_clone = vault_mode.clone();
    let pool = state.registry.pool().clone();
    run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        retry_on_busy("update_vault_settings", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            tx.execute(
                "UPDATE agent_settings SET vault_mode = ?1, updated_at = ?2 WHERE tenant_id = ?3",
                params![vm_clone, now_ms, tenant_for_settings],
            )?;
            tx.commit()?;
            Ok::<(), rusqlite::Error>(())
        })
        .map_err(|e| map_harness_resp(e, "update_vault_settings"))
    })
    .await?;

    if vault_mode != "ram_only" {
        state.ram_vault.clear_tenant(&principal.tenant_id);
    }

    Ok(Json(UpdateVaultSettingsResponse {
        vault_mode,
        vault_writable: writable,
        encrypted_vault_present: store.vault_path().exists(),
        updated_at: Utc::now().to_rfc3339(),
    }))
}

// -----------------------------------------------------------------------------
// 5. Bounded Argv Helper + Legacy Delegation to `routes/byos_setup.rs` (Story 16.2)
// -----------------------------------------------------------------------------

pub(crate) fn run_argv_only_command_bounded_pub(
    bin: &Path,
    args: &[&str],
    timeout_ms: u64,
) -> Result<(bool, String), String> {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(args).env_clear();
    for var in ["HOME", "PATH", "USER", "LOGNAME", "TERM", "LANG", "TMPDIR"] {
        if let Ok(val) = std::env::var(var) {
            cmd.env(var, val);
        }
    }
    cmd.env("CI", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning {}: {e}", bin.display()))?;
    let pid = child.id();
    let out_drain = child.stdout.take().map(spawn_bounded_pipe_drain);
    let err_drain = child.stderr.take().map(spawn_bounded_pipe_drain);
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout = out_drain.and_then(|h| h.join().ok()).unwrap_or_default();
                let stderr = err_drain.and_then(|h| h.join().ok()).unwrap_or_default();
                let combined =
                    bot_fleet::redact_secrets_from_text(&format!("{stdout}\n{stderr}"), &[]);
                return Ok((status.success(), combined.trim().to_string()));
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    #[cfg(unix)]
                    unsafe {
                        libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
                    }
                    #[cfg(not(unix))]
                    {
                        let _ = child.kill();
                    }
                    let _ = child.wait();
                    if let Some(h) = out_drain {
                        let _ = h.join();
                    }
                    if let Some(h) = err_drain {
                        let _ = h.join();
                    }
                    return Err("Process timed out inside bounded PGID budget".to_string());
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("Wait error: {e}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_live_models_pages;

    #[test]
    fn ut_parse_live_models_pages_ranks_real_gemini_ahead_of_antigravity_preview() {
        let payload = serde_json::json!({
            "models": [
                {
                    "name": "models/antigravity-preview-05-2026",
                    "displayName": "Antigravity Agent Preview",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/antigravity-preview-09-2026",
                    "displayName": "Antigravity Agent Preview",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-2.5-flash",
                    "displayName": "Gemini 2.5 Flash",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-3.1-pro-preview",
                    "displayName": "Gemini 3.1 Pro Preview",
                    "supportedGenerationMethods": ["generateContent"]
                }
            ]
        })
        .to_string();
        let models = parse_live_models_pages("gemini", &[payload]);
        assert!(!models.is_empty());
        assert_eq!(models[0].id, "gemini:gemini-3.1-pro-preview");
        assert!(models[0].recommended);
        assert!(models
            .iter()
            .filter(|m| m.id.contains("antigravity-preview"))
            .all(|m| !m.recommended));
    }

    #[tokio::test]
    async fn ut_vault_only_key_surfaces_in_list_toggle_and_delete() {
        use super::{
            handle_delete_vault_key, handle_list_vault_keys, handle_update_vault_key_status,
            UpdateVaultKeyStatusRequest,
        };
        use crate::daemon_auth::FlowPrincipal;
        use crate::routes::DaemonAppState;
        use crate::vault::VaultStore;
        use axum::{
            extract::{Extension, Path, State},
            Json,
        };
        use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
        use std::sync::Arc;

        let tmp = tempfile::tempdir().expect("tempdir");
        let db_path = tmp.path().join("vault-keys-test.sqlite");
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let state = DaemonAppState::new(reg, "127.0.0.1".to_string(), 0);
        let principal = FlowPrincipal {
            tenant_id: "local-default".to_string(),
            user_id: "local-operator".to_string(),
            role: "editor".to_string(),
        };

        // Store directly in VaultStore with ZERO agent_settings SQLite rows.
        VaultStore::from_workspace_root(tmp.path())
            .upsert_secret_scoped("local-default", "google", "AIzaSyVaultOnlyTest12345", None)
            .expect("upsert secret");

        let Json(listed) =
            handle_list_vault_keys(State(state.clone()), Extension(principal.clone()))
                .await
                .expect("list vault keys");
        let gemini_key = listed
            .iter()
            .find(|k| k.provider_id == "gemini")
            .expect("gemini key surfaced from VaultStore");
        assert_eq!(gemini_key.id, "vault-gemini");
        assert!(gemini_key.enabled);
        assert!(!gemini_key.key_hint.contains("VaultOnlyTest12345"));

        // Toggle inactive using synthesized vault-gemini id
        let Json(toggled_off) = handle_update_vault_key_status(
            State(state.clone()),
            Extension(principal.clone()),
            Path("vault-gemini".to_string()),
            Json(UpdateVaultKeyStatusRequest {
                enabled: false,
                exclusive: None,
            }),
        )
        .await
        .expect("toggle vault-only key inactive");
        assert!(!toggled_off.enabled);
        assert_eq!(toggled_off.status, "inactive");

        let (creds, _) =
            crate::routes::bot_fleet::load_tenant_byok_credentials(&state, "local-default");
        assert!(!creds.iter().any(|c| c.provider_id == "gemini"));

        // Delete using persisted row id or provider id removes secret cleanly
        let Json(deleted) = handle_delete_vault_key(
            State(state.clone()),
            Extension(principal.clone()),
            Path("vault-gemini".to_string()),
        )
        .await
        .expect("delete vault key");
        assert!(deleted.deleted);

        let Json(listed_after) = handle_list_vault_keys(State(state), Extension(principal))
            .await
            .expect("list after delete");
        assert!(!listed_after.iter().any(|k| k.provider_id == "gemini"));
    }

    #[tokio::test]
    async fn ut_multi_key_and_gemini_decision_slot_switch_exclusively() {
        use super::{
            handle_list_vault_keys, handle_update_vault_key_status, handle_upsert_vault_key,
            UpdateVaultKeyStatusRequest, UpsertVaultKeyRequest,
        };
        use crate::daemon_auth::FlowPrincipal;
        use crate::routes::DaemonAppState;
        use axum::{
            extract::{Extension, Path, State},
            Json,
        };
        use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
        use std::sync::Arc;

        let tmp = tempfile::tempdir().expect("tempdir");
        let db_path = tmp.path().join("multi-key-test.sqlite");
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let state = DaemonAppState::new(reg, "127.0.0.1".to_string(), 0);
        let principal = FlowPrincipal {
            tenant_id: "local-default".to_string(),
            user_id: "local-operator".to_string(),
            role: "editor".to_string(),
        };

        // 1. Seed a Decision Engine Gemini key (`gemini_decision_1` — Section 3 isolated)
        let Json(dec_key) = handle_upsert_vault_key(
            State(state.clone()),
            Extension(principal.clone()),
            Json(UpsertVaultKeyRequest {
                provider_id: "gemini_decision_1".to_string(),
                api_key: ["AIza", "Sy", "0000000000000001"].concat(),
                vault_mode: "vault_0600".to_string(),
                key_label: None,
            }),
        )
        .await
        .expect("upsert decision slot key");
        assert_eq!(dec_key.provider_id, "gemini_decision_1");

        // 2. Add two Section 2 Gemini keys ("gemini" primary + "Work Studio" named)
        let Json(default_gem_key) = handle_upsert_vault_key(
            State(state.clone()),
            Extension(principal.clone()),
            Json(UpsertVaultKeyRequest {
                provider_id: "gemini".to_string(),
                api_key: ["AIza", "Sy", "0000000000000002"].concat(),
                vault_mode: "vault_0600".to_string(),
                key_label: None,
            }),
        )
        .await
        .expect("upsert primary gemini key");
        assert_eq!(default_gem_key.provider_id, "gemini");

        let Json(work_key) = handle_upsert_vault_key(
            State(state.clone()),
            Extension(principal.clone()),
            Json(UpsertVaultKeyRequest {
                provider_id: "gemini".to_string(),
                api_key: ["AIza", "Sy", "0000000000000003"].concat(),
                vault_mode: "vault_0600".to_string(),
                key_label: Some("Work Studio".to_string()),
            }),
        )
        .await
        .expect("upsert named work key");
        assert_eq!(work_key.provider_id, "gemini::work-studio");

        let Json(all_keys) =
            handle_list_vault_keys(State(state.clone()), Extension(principal.clone()))
                .await
                .expect("list multi keys");
        assert_eq!(all_keys.len(), 3);

        // 3. Exclusive switch to Work Studio deactivates sibling Section 2 `gemini`, leaving Section 3 `gemini_decision_1` active
        let Json(switched) = handle_update_vault_key_status(
            State(state.clone()),
            Extension(principal.clone()),
            Path(work_key.id.clone()),
            Json(UpdateVaultKeyStatusRequest {
                enabled: true,
                exclusive: Some(true),
            }),
        )
        .await
        .expect("exclusive switch");
        assert!(switched.enabled);

        let Json(after_switch) = handle_list_vault_keys(State(state.clone()), Extension(principal))
            .await
            .expect("list after switch");
        let dec_after = after_switch
            .iter()
            .find(|k| k.id == dec_key.id)
            .expect("decision key");
        let primary_after = after_switch
            .iter()
            .find(|k| k.id == default_gem_key.id)
            .expect("primary gemini key");
        let work_after = after_switch
            .iter()
            .find(|k| k.id == work_key.id)
            .expect("work key");
        assert!(
            dec_after.enabled,
            "Section 3 gemini_decision_1 must remain isolated and active"
        );
        assert!(
            !primary_after.enabled,
            "Section 2 sibling gemini key must deactivate"
        );
        assert!(work_after.enabled);

        // Runtime BYOK loader resolves the active Work key cleanly under canonical `gemini` alongside Section 3 `gemini_decision_1`.
        let (creds, _) =
            crate::routes::bot_fleet::load_tenant_byok_credentials(&state, "local-default");
        let expected_work_key = ["AIza", "Sy", "0000000000000003"].concat();
        let expected_dec_key = ["AIza", "Sy", "0000000000000001"].concat();
        assert!(creds
            .iter()
            .any(|c| c.provider_id == "gemini" && c.api_key.as_str() == expected_work_key));
        assert!(creds.iter().any(
            |c| c.provider_id == "gemini_decision_1" && c.api_key.as_str() == expected_dec_key
        ));
    }
}
