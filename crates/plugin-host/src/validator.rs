// @story 08.1
// @implements AC-03, AC-06
use domain::token_budget::count_exact_bpe_tokens;
use std::collections::BTreeSet;
use thiserror::Error;

pub const MAX_FRONTMATTER_TOKENS: usize = 100;
pub const MAX_FRONTMATTER_BYTES: usize = 1_024;
pub const MAX_LESSON_FRONTMATTER_CHARS: usize = 400;
pub const MAX_LESSON_DESCRIPTION_CHARS: usize = 160;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("Frontmatter must start and end with '---' line delimiters")]
    InvalidFrontmatterDelimiters,
    #[error("Frontmatter exceeds 100-token budget: {tokens} tokens estimated (limit: {limit})")]
    FrontmatterExceedsTokenBudget { tokens: usize, limit: usize },
    #[error("Frontmatter exceeds {limit}-byte hard ceiling: {bytes} bytes")]
    FrontmatterExceedsByteBudget { bytes: usize, limit: usize },
    #[error("Frontmatter exceeds {limit}-char hard ceiling: {chars} chars")]
    FrontmatterExceedsCharBudget { chars: usize, limit: usize },
    #[error("Description exceeds {limit}-char ceiling: {chars} chars")]
    DescriptionExceedsCharBudget { chars: usize, limit: usize },
    #[error("Missing required field in frontmatter: {0}")]
    MissingRequiredField(String),
    #[error("Invalid risk tier: {0} (must be 1, 2, or 3)")]
    InvalidRiskTier(u8),
    #[error("Unsafe YAML construct disallowed in frontmatter: {0}")]
    UnsafeYamlConstruct(String),
    #[error("YAML parse error: {0}")]
    YamlParseError(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrontmatterMetadata {
    pub name: String,
    pub version: Option<String>,
    pub description: String,
    pub category: Option<String>,
    pub entry_point: Option<String>,
    pub capabilities_required: Vec<String>,
    pub risk_tier: Option<u8>,
    pub tags: Vec<String>,
    pub primary_goal: Option<String>,
    pub deliverable_kinds: Vec<String>,
    pub positive_triggers: Vec<String>,
    pub anti_triggers: Vec<String>,
    pub tokens: usize,
    pub bytes: usize,
}

/// Conservative character/word token estimator kept as a safety floor alongside cl100k_base BPE.
pub fn estimate_token_count(text: &str) -> usize {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0;
    }
    let char_estimate = trimmed.chars().count().div_ceil(4);
    let word_estimate = ((trimmed.split_whitespace().count() as f64) * 1.33).ceil() as usize;
    std::cmp::max(char_estimate, word_estimate)
}

fn extract_bounded_frontmatter(raw_content: &str) -> Result<&str, ValidationError> {
    let content = raw_content.strip_prefix('\u{FEFF}').unwrap_or(raw_content);
    let after_open = if let Some(rest) = content.strip_prefix("---\r\n") {
        rest
    } else if let Some(rest) = content.strip_prefix("---\n") {
        rest
    } else {
        return Err(ValidationError::InvalidFrontmatterDelimiters);
    };

    let mut offset = 0usize;
    for segment in after_open.split_inclusive('\n') {
        let line_no_nl = segment.strip_suffix('\n').unwrap_or(segment);
        let line = line_no_nl.strip_suffix('\r').unwrap_or(line_no_nl);
        if line == "---" {
            return Ok(after_open[..offset].trim());
        }
        offset += segment.len();
    }

    if after_open[offset..].trim_end_matches('\r') == "---" {
        return Ok(after_open[..offset].trim());
    }

    Err(ValidationError::InvalidFrontmatterDelimiters)
}

fn reject_unsafe_yaml_tokens(yaml_body: &str) -> Result<(), ValidationError> {
    let mut in_single = false;
    let mut in_double = false;
    let mut in_block_scalar_indent: Option<usize> = None;
    for raw_line in yaml_body.lines() {
        let line_indent = raw_line.len() - raw_line.trim_start_matches(' ').len();
        if let Some(block_indent) = in_block_scalar_indent {
            if raw_line.trim().is_empty() || line_indent > block_indent {
                continue;
            }
            in_block_scalar_indent = None;
        }
        let mut escaped = false;
        let bytes = raw_line.as_bytes();
        let mut idx = 0usize;

        while idx < bytes.len() {
            let b = bytes[idx];
            if in_double {
                if escaped {
                    escaped = false;
                } else if b == b'\\' {
                    escaped = true;
                } else if b == b'"' {
                    in_double = false;
                }
                idx += 1;
                continue;
            }
            if in_single {
                if b == b'\'' {
                    if idx + 1 < bytes.len() && bytes[idx + 1] == b'\'' {
                        idx += 2;
                        continue;
                    }
                    in_single = false;
                }
                idx += 1;
                continue;
            }
            match b {
                b'"' => in_double = true,
                b'\'' => in_single = true,
                b'#' if idx == 0 || bytes[idx - 1].is_ascii_whitespace() => break,
                b'|' | b'>'
                    if idx > 0
                        && bytes[..idx]
                            .iter()
                            .rev()
                            .find(|&&c| c != b' ' && c != b'\t')
                            == Some(&b':')
                        && raw_line[idx + 1..]
                            .trim_matches(|c| matches!(c, '+' | '-' | ' ' | '\t'))
                            .chars()
                            .all(|c| c.is_ascii_digit()) =>
                {
                    in_block_scalar_indent = Some(line_indent);
                    break;
                }
                b'&' | b'*' | b'!' => {
                    let prev_ok = idx == 0
                        || bytes[idx - 1].is_ascii_whitespace()
                        || matches!(bytes[idx - 1], b':' | b'[' | b'{' | b',');
                    let next_non_ws =
                        idx + 1 < bytes.len() && !bytes[idx + 1].is_ascii_whitespace();
                    if prev_ok && next_non_ws {
                        let kind = match b {
                            b'&' => "YAML anchors (&)",
                            b'*' => "YAML aliases (*)",
                            _ => "YAML custom tags (!)",
                        };
                        return Err(ValidationError::UnsafeYamlConstruct(kind.to_string()));
                    }
                }
                _ => {}
            }
            idx += 1;
        }
    }
    Ok(())
}

fn check_duplicate_top_level_keys(yaml_body: &str) -> Result<(), ValidationError> {
    let mut scope_stack: Vec<(usize, BTreeSet<String>)> = vec![(0, BTreeSet::new())];
    let mut in_single = false;
    let mut in_double = false;
    let mut block_indent: Option<usize> = None;
    for line in yaml_body.lines() {
        let indent = line.len() - line.trim_start_matches(' ').len();
        if let Some(bi) = block_indent {
            if line.trim().is_empty() || indent > bi {
                continue;
            }
            block_indent = None;
        }
        let was_in_quoted = in_single || in_double;
        let mut esc = false;
        let bytes = line.as_bytes();
        let mut idx = 0usize;
        while idx < bytes.len() {
            let b = bytes[idx];
            if in_double {
                if esc {
                    esc = false;
                } else if b == b'\\' {
                    esc = true;
                } else if b == b'"' {
                    in_double = false;
                }
            } else if in_single {
                if b == b'\'' {
                    if idx + 1 < bytes.len() && bytes[idx + 1] == b'\'' {
                        idx += 2;
                        continue;
                    }
                    in_single = false;
                }
            } else if b == b'"' {
                in_double = true;
            } else if b == b'\'' {
                in_single = true;
            } else if b == b'#' && (idx == 0 || bytes[idx - 1].is_ascii_whitespace()) {
                break;
            }
            idx += 1;
        }
        if was_in_quoted {
            continue;
        }
        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.starts_with('{') && trimmed.ends_with('}') {
            let inner = &trimmed[1..trimmed.len() - 1];
            let mut flow_seen = BTreeSet::new();
            for pair in inner.split(',') {
                if let Some((raw_k, _)) = pair.split_once(':') {
                    let fk = serde_yaml::from_str::<String>(raw_k.trim()).unwrap_or_else(|_| {
                        raw_k
                            .trim()
                            .trim_matches('"')
                            .trim_matches('\'')
                            .to_string()
                    });
                    if !fk.is_empty() && !flow_seen.insert(fk.clone()) {
                        return Err(ValidationError::YamlParseError(format!(
                            "Duplicate YAML flow key '{fk}'"
                        )));
                    }
                }
            }
            continue;
        }
        if trimmed.starts_with("- ") || trimmed == "-" {
            while scope_stack.len() > 1 && scope_stack.last().is_some_and(|(si, _)| *si > indent) {
                scope_stack.pop();
            }
            // Start a fresh item key scope under list item indent + 2
            scope_stack.push((indent + 2, BTreeSet::new()));
            let after_dash = trimmed.strip_prefix('-').unwrap_or("").trim_start();
            if let Some((raw_k, rest)) = after_dash.split_once(':') {
                if rest.is_empty() || rest.starts_with(char::is_whitespace) {
                    let k = serde_yaml::from_str::<String>(raw_k.trim()).unwrap_or_else(|_| {
                        raw_k
                            .trim()
                            .trim_matches('"')
                            .trim_matches('\'')
                            .to_string()
                    });
                    if let Some((_, set)) = scope_stack.last_mut() {
                        if !k.is_empty() && !set.insert(k.clone()) {
                            return Err(ValidationError::YamlParseError(format!(
                                "Duplicate YAML key '{k}'"
                            )));
                        }
                    }
                }
            }
            continue;
        }
        while scope_stack.len() > 1 && scope_stack.last().is_some_and(|(si, _)| *si > indent) {
            scope_stack.pop();
        }
        if scope_stack.last().is_some_and(|(si, _)| *si < indent) {
            scope_stack.push((indent, BTreeSet::new()));
        }
        if let Some((key, rest)) = trimmed.split_once(':') {
            if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
                continue;
            }
            let k = serde_yaml::from_str::<String>(key.trim())
                .unwrap_or_else(|_| key.trim().trim_matches('"').trim_matches('\'').to_string());
            if let Some((_, seen)) = scope_stack.last_mut() {
                if !k.is_empty() && !seen.insert(k.clone()) {
                    return Err(ValidationError::YamlParseError(format!(
                        "Duplicate YAML key '{k}'"
                    )));
                }
            }
            let rtrim = rest.trim();
            if rtrim.starts_with('|') || rtrim.starts_with('>') {
                block_indent = Some(indent);
            }
        }
    }
    Ok(())
}

fn mapping_str<'a>(
    map: &'a serde_yaml::Mapping,
    keys: &[&str],
) -> Result<Option<&'a str>, ValidationError> {
    for &key in keys {
        let yaml_key = serde_yaml::Value::String(key.to_string());
        if let Some(val) = map.get(&yaml_key) {
            let s = val.as_str().ok_or_else(|| {
                ValidationError::YamlParseError(format!("Field '{key}' must be a string"))
            })?;
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Ok(Some(trimmed));
            }
        }
    }
    Ok(None)
}

fn mapping_string_list(
    map: &serde_yaml::Mapping,
    key: &str,
) -> Result<Vec<String>, ValidationError> {
    let yaml_key = serde_yaml::Value::String(key.to_string());
    let Some(val) = map.get(&yaml_key) else {
        return Ok(Vec::new());
    };
    let seq = val
        .as_sequence()
        .ok_or_else(|| ValidationError::YamlParseError(format!("Field '{key}' must be a list")))?;
    let mut out = Vec::with_capacity(seq.len());
    for item in seq {
        let s = item.as_str().ok_or_else(|| {
            ValidationError::YamlParseError(format!("List element in '{key}' must be a string"))
        })?;
        let trimmed = s.trim();
        if trimmed.is_empty() {
            return Err(ValidationError::YamlParseError(format!(
                "Field '{key}' items must be non-empty strings"
            )));
        }
        out.push(trimmed.to_string());
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LessonFrontmatterMetadata {
    pub name: String,
    pub version: String,
    pub description: String,
    pub stage_affinity: String,
    pub token_cost_estimate: usize,
    pub user_guide_visible: bool,
    pub tokens: usize,
    pub chars: usize,
    pub bytes: usize,
}

/// Strips a valid leading `---...---` YAML frontmatter block if present, returning the Markdown body.
pub fn strip_markdown_frontmatter(raw_content: &str) -> &str {
    let content = raw_content.strip_prefix('\u{FEFF}').unwrap_or(raw_content);
    let after_open = if let Some(rest) = content.strip_prefix("---\r\n") {
        rest
    } else if let Some(rest) = content.strip_prefix("---\n") {
        rest
    } else {
        return content;
    };

    let mut offset = 0usize;
    for segment in after_open.split_inclusive('\n') {
        let line_no_nl = segment.strip_suffix('\n').unwrap_or(segment);
        let line = line_no_nl.strip_suffix('\r').unwrap_or(line_no_nl);
        if line == "---" {
            return after_open[offset + segment.len()..].trim_start_matches(['\r', '\n']);
        }
        offset += segment.len();
    }

    if after_open[offset..].trim_end_matches('\r') == "---" {
        return "";
    }

    content
}

fn validate_frontmatter_header(
    raw_content: &str,
    enforce_char_limit: bool,
) -> Result<(&str, usize, usize, usize), ValidationError> {
    let yaml_body = extract_bounded_frontmatter(raw_content)?;
    let bytes = yaml_body.len();
    if bytes > MAX_FRONTMATTER_BYTES {
        return Err(ValidationError::FrontmatterExceedsByteBudget {
            bytes,
            limit: MAX_FRONTMATTER_BYTES,
        });
    }
    let chars = yaml_body.chars().count();
    if enforce_char_limit && chars > MAX_LESSON_FRONTMATTER_CHARS {
        return Err(ValidationError::FrontmatterExceedsCharBudget {
            chars,
            limit: MAX_LESSON_FRONTMATTER_CHARS,
        });
    }

    reject_unsafe_yaml_tokens(yaml_body)?;
    check_duplicate_top_level_keys(yaml_body)?;

    let bpe_tokens = count_exact_bpe_tokens(yaml_body);
    let tokens = std::cmp::max(bpe_tokens, estimate_token_count(yaml_body));
    if tokens > MAX_FRONTMATTER_TOKENS {
        return Err(ValidationError::FrontmatterExceedsTokenBudget {
            tokens,
            limit: MAX_FRONTMATTER_TOKENS,
        });
    }

    Ok((yaml_body, tokens, chars, bytes))
}

/// Parses and validates bounded agentskills.io YAML frontmatter via serde_yaml + cl100k_base BPE.
pub fn parse_and_validate_skill_frontmatter(
    raw_content: &str,
) -> Result<FrontmatterMetadata, ValidationError> {
    let yaml_body = extract_bounded_frontmatter(raw_content)?;
    let bytes = yaml_body.len();
    if bytes > MAX_FRONTMATTER_BYTES {
        return Err(ValidationError::FrontmatterExceedsByteBudget {
            bytes,
            limit: MAX_FRONTMATTER_BYTES,
        });
    }
    reject_unsafe_yaml_tokens(yaml_body)?;
    check_duplicate_top_level_keys(yaml_body)?;

    let parsed: serde_yaml::Value = serde_yaml::from_str(yaml_body)
        .map_err(|e| ValidationError::YamlParseError(e.to_string()))?;
    let map = parsed.as_mapping().ok_or_else(|| {
        ValidationError::YamlParseError("Frontmatter must be a YAML mapping".to_string())
    })?;

    const ROUTING_V2_KEYS: &[&str] = &[
        "primary_goal",
        "deliverable_kinds",
        "tags",
        "positive_triggers",
        "anti_triggers",
    ];
    let has_routing_v2_keys = ROUTING_V2_KEYS
        .iter()
        .any(|k| map.contains_key(serde_yaml::Value::String((*k).to_string())));

    let core_yaml_owned;
    let token_check_yaml = if has_routing_v2_keys {
        let mut core_map = map.clone();
        for k in ROUTING_V2_KEYS {
            core_map.remove(serde_yaml::Value::String((*k).to_string()));
        }
        let serialized = serde_yaml::to_string(&serde_yaml::Value::Mapping(core_map))
            .map_err(|e| ValidationError::YamlParseError(e.to_string()))?;
        core_yaml_owned = serialized
            .strip_prefix("---\n")
            .unwrap_or(&serialized)
            .trim()
            .to_string();
        core_yaml_owned.as_str()
    } else {
        yaml_body
    };

    let bpe_tokens = count_exact_bpe_tokens(token_check_yaml);
    let tokens = std::cmp::max(bpe_tokens, estimate_token_count(token_check_yaml));
    if tokens > MAX_FRONTMATTER_TOKENS {
        return Err(ValidationError::FrontmatterExceedsTokenBudget {
            tokens,
            limit: MAX_FRONTMATTER_TOKENS,
        });
    }

    let name = mapping_str(map, &["name", "id", "title"])?
        .ok_or_else(|| ValidationError::MissingRequiredField("name".to_string()))?
        .to_string();
    let description = mapping_str(map, &["description", "short_summary", "desc"])?
        .ok_or_else(|| ValidationError::MissingRequiredField("description".to_string()))?
        .to_string();
    let version = mapping_str(map, &["version"])?.map(|s| s.to_string());
    let entry_key = serde_yaml::Value::String("entry_point".to_string());
    let entry_point = if let Some(val) = map.get(&entry_key) {
        let s = val.as_str().ok_or_else(|| {
            ValidationError::YamlParseError("Field 'entry_point' must be a string".to_string())
        })?;
        let trimmed = s.trim();
        if trimmed.is_empty() {
            return Err(ValidationError::YamlParseError(
                "Field 'entry_point' must not be empty".to_string(),
            ));
        }
        Some(trimmed.to_string())
    } else {
        None
    };

    let tier_key = serde_yaml::Value::String("risk_tier".to_string());
    let risk_tier = if let Some(val) = map.get(&tier_key) {
        let raw_num = val.as_u64().ok_or_else(|| {
            ValidationError::YamlParseError("risk_tier must be an integer".to_string())
        })?;
        let tier = u8::try_from(raw_num).unwrap_or(u8::MAX);
        if !(1..=3).contains(&tier) {
            return Err(ValidationError::InvalidRiskTier(tier));
        }
        Some(tier)
    } else {
        None
    };

    let capabilities_required = mapping_string_list(map, "capabilities_required")?;
    let tags = mapping_string_list(map, "tags")?;
    let primary_goal = mapping_str(map, &["primary_goal"])?.map(|s| s.to_string());
    if let Some(ref pg) = primary_goal {
        if pg.chars().count() > 240 {
            return Err(ValidationError::YamlParseError(
                "Field 'primary_goal' exceeds 240-char ceiling".to_string(),
            ));
        }
    }
    let deliverable_kinds = mapping_string_list(map, "deliverable_kinds")?;
    let positive_triggers = mapping_string_list(map, "positive_triggers")?;
    let anti_triggers = mapping_string_list(map, "anti_triggers")?;

    let top_category = mapping_str(map, &["category"])?;
    let nested_category = if top_category.is_none() {
        let meta_key = serde_yaml::Value::String("metadata".to_string());
        if let Some(meta_val) = map.get(&meta_key) {
            if let Some(meta_map) = meta_val.as_mapping() {
                mapping_str(meta_map, &["category"])?
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };
    let category = match top_category.or(nested_category) {
        Some(raw_cat) => {
            if matches!(raw_cat, "core" | "domain" | "craft") {
                Some(raw_cat.to_string())
            } else {
                return Err(ValidationError::YamlParseError(format!(
                    "Field 'category' must be one of 'core', 'domain', or 'craft', got '{raw_cat}'"
                )));
            }
        }
        None => None,
    };

    Ok(FrontmatterMetadata {
        name,
        version,
        description,
        category,
        entry_point,
        capabilities_required,
        risk_tier,
        tags,
        primary_goal,
        deliverable_kinds,
        positive_triggers,
        anti_triggers,
        tokens,
        bytes,
    })
}

/// Validates SKILL.md frontmatter and returns the calibrated token count.
pub fn validate_skill_frontmatter(raw_content: &str) -> Result<usize, ValidationError> {
    parse_and_validate_skill_frontmatter(raw_content).map(|meta| meta.tokens)
}

/// Parses and validates compact scalar-only YAML frontmatter for `packages/design-craft/lessons/*.md`.
/// Enforces `<= 100` tokens, `<= 400` chars, `<= 1,024` bytes, `description <= 160` chars, and keeps
/// trigger arrays (`when_to_use`, `when_not_to_use`, `pairs_with`) out of Tier-1 YAML frontmatter.
pub fn parse_and_validate_lesson_frontmatter(
    raw_content: &str,
) -> Result<LessonFrontmatterMetadata, ValidationError> {
    let (yaml_body, tokens, chars, bytes) = validate_frontmatter_header(raw_content, true)?;
    let parsed: serde_yaml::Value = serde_yaml::from_str(yaml_body)
        .map_err(|e| ValidationError::YamlParseError(e.to_string()))?;
    let map = parsed.as_mapping().ok_or_else(|| {
        ValidationError::YamlParseError("Frontmatter must be a YAML mapping".to_string())
    })?;

    for forbidden_array in ["when_to_use", "when_not_to_use", "pairs_with"] {
        let key = serde_yaml::Value::String(forbidden_array.to_string());
        if map.contains_key(&key) {
            return Err(ValidationError::YamlParseError(format!(
                "Field '{forbidden_array}' belongs in Zone-2 sidecar index, not Tier-1 lesson frontmatter"
            )));
        }
    }

    let name = mapping_str(map, &["name", "id", "title"])?
        .ok_or_else(|| ValidationError::MissingRequiredField("name".to_string()))?
        .to_string();
    let version = mapping_str(map, &["version"])?
        .unwrap_or("1.0.0")
        .to_string();
    let description = mapping_str(map, &["description", "short_summary", "desc"])?
        .ok_or_else(|| ValidationError::MissingRequiredField("description".to_string()))?
        .to_string();
    let desc_chars = description.chars().count();
    if desc_chars > MAX_LESSON_DESCRIPTION_CHARS {
        return Err(ValidationError::DescriptionExceedsCharBudget {
            chars: desc_chars,
            limit: MAX_LESSON_DESCRIPTION_CHARS,
        });
    }
    let stage_affinity = mapping_str(map, &["stage_affinity"])?
        .unwrap_or("all")
        .to_string();

    let token_cost_key = serde_yaml::Value::String("token_cost_estimate".to_string());
    let token_cost_estimate = if let Some(val) = map.get(&token_cost_key) {
        let raw_num = val.as_u64().ok_or_else(|| {
            ValidationError::YamlParseError(
                "token_cost_estimate must be a non-negative integer".to_string(),
            )
        })?;
        usize::try_from(raw_num).unwrap_or(usize::MAX)
    } else {
        estimate_token_count(strip_markdown_frontmatter(raw_content))
    };

    let visible_key = serde_yaml::Value::String("user_guide_visible".to_string());
    let user_guide_visible = if let Some(val) = map.get(&visible_key) {
        val.as_bool().ok_or_else(|| {
            ValidationError::YamlParseError("user_guide_visible must be a boolean".to_string())
        })?
    } else {
        true
    };

    Ok(LessonFrontmatterMetadata {
        name,
        version,
        description,
        stage_affinity,
        token_cost_estimate,
        user_guide_visible,
        tokens,
        chars,
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_valid_compact_frontmatter() {
        let fm = r#"---
name: intent-clarifier-sdi
version: 1.0.0
description: Discovers user intent and presents visual clarification variants
risk_tier: 1
---
# Content here"#;
        let tokens = validate_skill_frontmatter(fm).expect("Should pass validation");
        assert!(tokens <= 100);
        assert!(tokens > 0);
    }

    #[test]
    fn test_rejects_bloated_frontmatter_exceeding_100_tokens() {
        let bloated_desc = "very ".repeat(120);
        let fm = format!(
            r#"---
name: bloated-skill
description: {}
---"#,
            bloated_desc
        );
        let err = validate_skill_frontmatter(&fm).unwrap_err();
        assert!(matches!(
            err,
            ValidationError::FrontmatterExceedsByteBudget { .. }
                | ValidationError::FrontmatterExceedsTokenBudget { .. }
        ));
    }

    #[test]
    fn test_rejects_missing_required_fields() {
        let fm = r#"---
version: 1.0.0
tags: [test]
---"#;
        let err = validate_skill_frontmatter(fm).unwrap_err();
        assert_eq!(
            err,
            ValidationError::MissingRequiredField("name".to_string())
        );
    }

    #[test]
    fn test_frontmatter_v2_fields_and_backward_compat() {
        let v1_fm = r#"---
name: legacy-skill
version: 1.0.0
description: Legacy v1 skill without routing v2 metadata
risk_tier: 1
---
# Legacy"#;
        let v1 = parse_and_validate_skill_frontmatter(v1_fm).expect("v1 frontmatter must pass");
        assert!(v1.primary_goal.is_none());
        assert!(v1.deliverable_kinds.is_empty());
        assert!(v1.positive_triggers.is_empty());
        assert!(v1.anti_triggers.is_empty());

        let v2_fm = r#"---
name: shader-craft
version: 2.0.0
category: craft
description: Guides 4-tier optical FX engineering from CSS glass to GLSL shaders.
primary_goal: Engineer fast optical refraction and procedural 3D FX without CDN lock-in.
deliverable_kinds: [all]
tags: [shader, glsl, webgl, optics, refraction, frost, blur, particle, kính mờ, hiệu ứng]
positive_triggers: [shader, webgl, refraction, optics, frost]
anti_triggers: [crud table, login form]
risk_tier: 1
---
# Body"#;
        let v2 = parse_and_validate_skill_frontmatter(v2_fm).expect("v2 frontmatter must pass");
        assert_eq!(
            v2.primary_goal.as_deref(),
            Some("Engineer fast optical refraction and procedural 3D FX without CDN lock-in.")
        );
        assert_eq!(v2.deliverable_kinds, vec!["all".to_string()]);
        assert_eq!(v2.tags.len(), 10);
        assert_eq!(v2.positive_triggers.len(), 5);
        assert_eq!(v2.anti_triggers, vec!["crud table", "login form"]);
        assert!(v2.tokens <= MAX_FRONTMATTER_TOKENS);
        assert!(v2.bytes <= MAX_FRONTMATTER_BYTES);
    }
}
