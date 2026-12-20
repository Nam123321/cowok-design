//! Dynamic Model Registry (`Story 08.7 / ADR-009`).
//! Replaces hardcoded `default_model_for_provider` match arms with configurable,
//! data-driven model profiles carrying `supports_prompt_cache`, `cache_strategy`,
//! `context_window`, and `tier` capability metadata.

// @story 08.7
// @implements AC-03

use serde::{Deserialize, Serialize};

use crate::byok_gateway::canonical_provider_id;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelTier {
    Tier1Frontier,
    Tier2Fast,
    Tier3Local,
}

impl ModelTier {
    pub fn as_db_str(&self) -> &'static str {
        match self {
            Self::Tier1Frontier => "tier1_frontier",
            Self::Tier2Fast => "tier2_fast",
            Self::Tier3Local => "tier3_local",
        }
    }

    pub fn from_db_str(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "tier1_frontier" => Self::Tier1Frontier,
            "tier2_fast" => Self::Tier2Fast,
            "tier3_local" => Self::Tier3Local,
            _ => Self::Tier2Fast,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CacheStrategy {
    AnthropicEphemeral,
    GeminiCachedContent,
    OpenaiCacheKey,
    None,
}

impl CacheStrategy {
    pub fn as_db_str(&self) -> &'static str {
        match self {
            Self::AnthropicEphemeral => "anthropic_ephemeral",
            Self::GeminiCachedContent => "gemini_cached_content",
            Self::OpenaiCacheKey => "openai_cache_key",
            Self::None => "none",
        }
    }

    pub fn from_db_str(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "anthropic_ephemeral" => Self::AnthropicEphemeral,
            "gemini_cached_content" => Self::GeminiCachedContent,
            "openai_cache_key" => Self::OpenaiCacheKey,
            _ => Self::None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRegistryEntry {
    pub id: String,
    pub provider_id: String,
    pub model_id: String,
    pub display_name: String,
    pub tier: ModelTier,
    pub context_window: usize,
    pub supports_prompt_cache: bool,
    pub cache_strategy: CacheStrategy,
    pub is_default_for_provider: bool,
    pub enabled: bool,
    #[serde(default)]
    pub supports_thinking: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub supported_efforts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<String>,
}

/// Infers model thinking/reasoning capability and supported effort levels from live provider
/// metadata (`thinking_hint`) and model family identifiers.
pub fn infer_model_efforts(
    provider_id: &str,
    model_id: &str,
    thinking_hint: Option<bool>,
) -> (bool, Vec<String>, Option<String>) {
    let provider = canonical_provider_id(provider_id);
    let lower = model_id.trim().to_ascii_lowercase();

    if thinking_hint == Some(false) {
        return (false, Vec::new(), None);
    }

    match provider.as_str() {
        "gemini" => {
            if lower.contains("gemini-3") || lower.contains("gemini-4") || lower.contains("gemma-4")
            {
                return (
                    true,
                    vec![
                        "minimal".into(),
                        "low".into(),
                        "medium".into(),
                        "high".into(),
                    ],
                    Some("medium".into()),
                );
            }
            if thinking_hint == Some(true)
                || lower.contains("gemini-2.5")
                || lower.contains("thinking")
                || lower.contains("-latest")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
        "claude" => {
            if thinking_hint == Some(true)
                || lower.contains("claude-opus-4")
                || lower.contains("claude-sonnet-4")
                || lower.contains("claude-3-7")
                || lower.contains("claude-4")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into(), "max".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
        "openai" | "codex" => {
            if lower.contains("gpt-5.6")
                || lower.contains("gpt-5.4")
                || lower.contains("gpt-5.3")
                || lower.contains("gpt-reserve")
                || lower.contains("codex")
            {
                return (
                    true,
                    vec![
                        "low".into(),
                        "medium".into(),
                        "high".into(),
                        "xhigh".into(),
                        "max".into(),
                    ],
                    Some("medium".into()),
                );
            }
            if thinking_hint == Some(true)
                || lower.starts_with("o1")
                || lower.starts_with("o3")
                || lower.starts_with("o4")
                || lower.contains("gpt-5")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
        "deepseek" => {
            if thinking_hint == Some(true)
                || lower.contains("reasoner")
                || lower.contains("-r1")
                || lower.contains("r1")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
        "openrouter" => {
            if lower.contains("claude-sonnet-4")
                || lower.contains("claude-opus-4")
                || lower.contains("gemini-2.5")
                || lower.contains("gemini-3")
                || lower.contains("gemini-4")
                || lower.contains("/o3")
                || lower.contains("/o4")
                || lower.contains("gpt-5")
                || lower.contains("reasoner")
                || lower.contains("r1")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
        _ => {
            if thinking_hint == Some(true)
                || lower.contains("r1")
                || lower.contains("qwq")
                || lower.contains("thinking")
                || lower.contains("reason")
            {
                return (
                    true,
                    vec!["low".into(), "medium".into(), "high".into()],
                    Some("medium".into()),
                );
            }
            (false, Vec::new(), None)
        }
    }
}

pub fn enrich_entry_efforts(mut entry: ModelRegistryEntry) -> ModelRegistryEntry {
    if entry.supported_efforts.is_empty() {
        let (supports_thinking, efforts, default_effort) =
            infer_model_efforts(&entry.provider_id, &entry.model_id, None);
        entry.supports_thinking = supports_thinking;
        entry.supported_efforts = efforts;
        entry.default_effort = default_effort;
    } else if entry.default_effort.is_none() {
        entry.default_effort = entry.supported_efforts.first().cloned();
    }
    entry
}

const DEFAULT_MODEL_REGISTRY_SEED_JSON: &str = r#"[
  {
    "id": "seed-claude-sonnet",
    "providerId": "claude",
    "modelId": "claude-sonnet-4-5",
    "displayName": "Claude Sonnet 4.5",
    "tier": "tier1_frontier",
    "contextWindow": 200000,
    "supportsPromptCache": true,
    "cacheStrategy": "anthropic_ephemeral",
    "isDefaultForProvider": true,
    "enabled": true
  },
  {
    "id": "seed-claude-sonnet-46",
    "providerId": "claude",
    "modelId": "claude-sonnet-4-6",
    "displayName": "Claude Sonnet 4.6",
    "tier": "tier1_frontier",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "anthropic_ephemeral",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-claude-opus-46",
    "providerId": "claude",
    "modelId": "claude-opus-4-6",
    "displayName": "Claude Opus 4.6",
    "tier": "tier1_frontier",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "anthropic_ephemeral",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-gemini-pro",
    "providerId": "gemini",
    "modelId": "gemini-2.5-pro",
    "displayName": "Gemini 2.5 Pro",
    "tier": "tier1_frontier",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "gemini_cached_content",
    "isDefaultForProvider": true,
    "enabled": true
  },
  {
    "id": "seed-gemini-flash",
    "providerId": "gemini",
    "modelId": "gemini-3.5-flash",
    "displayName": "Gemini 3.5 Flash",
    "tier": "tier2_fast",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "gemini_cached_content",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-openai-gpt41",
    "providerId": "openai",
    "modelId": "gpt-4.1",
    "displayName": "GPT-4.1",
    "tier": "tier1_frontier",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "openai_cache_key",
    "isDefaultForProvider": true,
    "enabled": true
  },
  {
    "id": "seed-openai-gpt54",
    "providerId": "openai",
    "modelId": "gpt-5.4",
    "displayName": "GPT-5.4",
    "tier": "tier1_frontier",
    "contextWindow": 1000000,
    "supportsPromptCache": true,
    "cacheStrategy": "openai_cache_key",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-openai-o4mini",
    "providerId": "openai",
    "modelId": "o4-mini",
    "displayName": "o4-mini (Reasoning)",
    "tier": "tier2_fast",
    "contextWindow": 200000,
    "supportsPromptCache": true,
    "cacheStrategy": "openai_cache_key",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-openrouter-claude",
    "providerId": "openrouter",
    "modelId": "anthropic/claude-sonnet-4",
    "displayName": "OpenRouter Claude Sonnet 4",
    "tier": "tier1_frontier",
    "contextWindow": 200000,
    "supportsPromptCache": true,
    "cacheStrategy": "anthropic_ephemeral",
    "isDefaultForProvider": true,
    "enabled": true
  },
  {
    "id": "seed-deepseek-chat",
    "providerId": "deepseek",
    "modelId": "deepseek-chat",
    "displayName": "DeepSeek Chat",
    "tier": "tier2_fast",
    "contextWindow": 128000,
    "supportsPromptCache": true,
    "cacheStrategy": "none",
    "isDefaultForProvider": true,
    "enabled": true
  },
  {
    "id": "seed-deepseek-reasoner",
    "providerId": "deepseek",
    "modelId": "deepseek-reasoner",
    "displayName": "DeepSeek Reasoner (R1)",
    "tier": "tier1_frontier",
    "contextWindow": 128000,
    "supportsPromptCache": true,
    "cacheStrategy": "none",
    "isDefaultForProvider": false,
    "enabled": true
  },
  {
    "id": "seed-byos-qwen",
    "providerId": "byos",
    "modelId": "qwen2.5-coder:7b",
    "displayName": "Local Qwen 2.5 Coder 7B (BYOS)",
    "tier": "tier3_local",
    "contextWindow": 32768,
    "supportsPromptCache": false,
    "cacheStrategy": "none",
    "isDefaultForProvider": true,
    "enabled": true
  }
]"#;

/// Loads the built-in seed registry entries from embedded JSON (can be overridden by SQLite rows or config JSON).
pub fn builtin_seed_models() -> Vec<ModelRegistryEntry> {
    serde_json::from_str::<Vec<ModelRegistryEntry>>(DEFAULT_MODEL_REGISTRY_SEED_JSON)
        .unwrap_or_default()
        .into_iter()
        .map(enrich_entry_efforts)
        .collect()
}

/// Parses a JSON array of [`ModelRegistryEntry`] overrides (enabling live model updates without rebuilding).
pub fn parse_registry_json(raw: &str) -> Result<Vec<ModelRegistryEntry>, serde_json::Error> {
    serde_json::from_str(raw)
}

/// Lists enabled models from `entries` (optionally filtered by canonical `provider_id`).
pub fn list_registry_models(
    entries: &[ModelRegistryEntry],
    provider_filter: Option<&str>,
) -> Vec<ModelRegistryEntry> {
    let target_provider = provider_filter.map(canonical_provider_id);
    let mut out: Vec<ModelRegistryEntry> = entries
        .iter()
        .filter(|e| e.enabled)
        .filter(|e| match &target_provider {
            Some(pid) => canonical_provider_id(&e.provider_id) == *pid,
            None => true,
        })
        .cloned()
        .collect();
    out.sort_by(|a, b| {
        a.provider_id
            .cmp(&b.provider_id)
            .then_with(|| b.is_default_for_provider.cmp(&a.is_default_for_provider))
            .then_with(|| a.model_id.cmp(&b.model_id))
    });
    out
}

/// Resolves the active default [`ModelRegistryEntry`] for a canonical provider from `entries`,
/// falling back gracefully to `builtin_seed_models()`.
pub fn resolve_model_for_provider(
    entries: &[ModelRegistryEntry],
    provider_id: &str,
) -> Option<ModelRegistryEntry> {
    let canon = canonical_provider_id(provider_id);
    let find_in = |slice: &[ModelRegistryEntry]| -> Option<ModelRegistryEntry> {
        slice
            .iter()
            .find(|e| {
                e.enabled
                    && e.is_default_for_provider
                    && canonical_provider_id(&e.provider_id) == canon
            })
            .or_else(|| {
                slice
                    .iter()
                    .find(|e| e.enabled && canonical_provider_id(&e.provider_id) == canon)
            })
            .cloned()
    };
    find_in(entries).or_else(|| {
        let seeds = builtin_seed_models();
        find_in(&seeds)
    })
}

/// Resolves the [`CacheStrategy`] for a given `(provider_id, model_id)` pair from dynamic registry metadata.
pub fn resolve_cache_strategy(
    entries: &[ModelRegistryEntry],
    provider_id: &str,
    model_id: &str,
) -> CacheStrategy {
    let canon = canonical_provider_id(provider_id);
    if canon == "openrouter"
        && model_id
            .trim()
            .to_ascii_lowercase()
            .starts_with("anthropic/")
    {
        return CacheStrategy::AnthropicEphemeral;
    }
    let seeds = builtin_seed_models();
    let search = |slice: &[ModelRegistryEntry]| -> Option<CacheStrategy> {
        slice
            .iter()
            .find(|e| {
                e.enabled
                    && canonical_provider_id(&e.provider_id) == canon
                    && e.model_id == model_id
            })
            .or_else(|| {
                slice.iter().find(|e| {
                    e.enabled
                        && e.is_default_for_provider
                        && canonical_provider_id(&e.provider_id) == canon
                })
            })
            .map(|e| {
                if e.supports_prompt_cache {
                    e.cache_strategy
                } else {
                    CacheStrategy::None
                }
            })
    };
    search(entries)
        .or_else(|| search(&seeds))
        .unwrap_or(CacheStrategy::None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_seeded_and_overridden_models_dynamically() {
        let seeds = builtin_seed_models();
        assert!(seeds.len() >= 12);
        let claude = resolve_model_for_provider(&seeds, "anthropic").unwrap();
        assert_eq!(claude.model_id, "claude-sonnet-4-5");
        assert_eq!(claude.cache_strategy, CacheStrategy::AnthropicEphemeral);

        let custom = vec![ModelRegistryEntry {
            id: "override-openai".into(),
            provider_id: "openai".into(),
            model_id: "gpt-5-preview".into(),
            display_name: "GPT-5 Preview".into(),
            tier: ModelTier::Tier1Frontier,
            context_window: 1_000_000,
            supports_prompt_cache: true,
            cache_strategy: CacheStrategy::OpenaiCacheKey,
            is_default_for_provider: true,
            enabled: true,
            supports_thinking: true,
            supported_efforts: vec!["low".into(), "medium".into(), "high".into()],
            default_effort: Some("medium".into()),
        }];
        let resolved = resolve_model_for_provider(&custom, "openai").unwrap();
        assert_eq!(resolved.model_id, "gpt-5-preview");
        assert_eq!(
            resolve_cache_strategy(&custom, "openai", "gpt-5-preview"),
            CacheStrategy::OpenaiCacheKey
        );
    }
}
