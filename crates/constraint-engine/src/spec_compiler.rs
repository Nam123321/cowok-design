// @story 17.3
// @implements AC-03, AC-04 (SpecConstraintCompiler: Compiles 01_PRODUCT_BRIEF..09_QA_ACCEPTANCE + V43 Brand Assets + V43 Waivers into R31..R36)
//! Deterministic `<1ms` compiler transforming a project's 9 FE & UI/UX Living Specs
//! (`.cowok-design/specs/01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`), `V43 project_brand_assets`,
//! and `V43 design_exception_waivers` into a `CompiledProjectSpecContract` (`R31..R36`)
//! strictly gated by `ProvenanceStatus` (`CONFIRMED -> BLOCKER`, `INFERRED -> WARN`, `MISSING -> INFO`).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use domain::{CanonicalSpecKey, HarnessError, ProvenanceStatus};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::ConstraintSeverity;

pub const SPEC_RULE_CODES: [&str; 6] = ["R31", "R32", "R33", "R34", "R35", "R36"];

/// Precedence law enforced by Story 17.3:
/// `Confirmed Project Spec SSOT > User Locked Receipt > creative-direction Baseline`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RulePrecedenceTier {
    CreativeDirectionBaseline = 1,
    UserLockedReceipt = 2,
    ConfirmedProjectSpecSsot = 3,
}

fn default_inferred_provenance() -> ProvenanceStatus {
    ProvenanceStatus::Inferred
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredDisplayMode {
    pub mode_id: String,
    pub label: String,
    #[serde(default = "default_contrast_floor_bps")]
    pub contrast_floor_bps: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_token: Option<String>,
    #[serde(default = "default_inferred_provenance")]
    pub provenance: ProvenanceStatus,
}

fn default_contrast_floor_bps() -> u32 {
    450 // 4.5:1 WCAG AA floor expressed as integer basis-points * 100 (zero floats)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModeAssetRequirement {
    pub asset_slot: String,
    pub display_mode_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256_hex: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    #[serde(default)]
    pub min_clearspace_px: u32,
    #[serde(default)]
    pub min_width_px: u32,
    #[serde(default = "default_inferred_provenance")]
    pub provenance: ProvenanceStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticTokenContract {
    #[serde(default)]
    pub allowed_css_vars: Vec<String>,
    #[serde(default)]
    pub forbid_tailwind: bool,
    #[serde(default)]
    pub forbid_raw_hex: bool,
    #[serde(default = "default_contrast_floor_bps")]
    pub min_contrast_bps: u32,
    #[serde(default)]
    pub typography_fonts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_library: Option<String>,
    #[serde(default = "default_inferred_provenance")]
    pub provenance: ProvenanceStatus,
}

impl Default for SemanticTokenContract {
    fn default() -> Self {
        Self {
            allowed_css_vars: Vec::new(),
            forbid_tailwind: false,
            forbid_raw_hex: false,
            min_contrast_bps: default_contrast_floor_bps(),
            typography_fonts: Vec::new(),
            icon_library: None,
            provenance: ProvenanceStatus::Missing,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedReceiptRule {
    pub ff_id: String,
    #[serde(default)]
    pub locked_properties: Vec<String>,
    pub source_spec_key: String,
    #[serde(default = "default_inferred_provenance")]
    pub provenance: ProvenanceStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractionStateContract {
    #[serde(default)]
    pub registered_fx_kinds: Vec<String>,
    #[serde(default)]
    pub required_view_states: Vec<String>,
    #[serde(default)]
    pub required_data_fields: Vec<String>,
    #[serde(default = "default_inferred_provenance")]
    pub provenance: ProvenanceStatus,
}

impl Default for InteractionStateContract {
    fn default() -> Self {
        Self {
            registered_fx_kinds: Vec::new(),
            required_view_states: vec![
                "DEFAULT".to_string(),
                "LOADING".to_string(),
                "EMPTY".to_string(),
                "ERROR".to_string(),
            ],
            required_data_fields: Vec::new(),
            provenance: ProvenanceStatus::Inferred,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveDesignWaiver {
    pub id: String,
    pub screen_id: String,
    pub element_ff_id: String,
    pub exempted_rule_codes: Vec<String>,
    pub conflict_summary: String,
    #[serde(default)]
    pub user_note: String,
    pub patch_sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_id: Option<String>,
    #[serde(default = "default_active_status")]
    pub status: String,
}

fn default_active_status() -> String {
    "ACTIVE".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledRuleEntry {
    pub rule_code: String,
    pub source_spec_key: String,
    pub source_spec_sha256: String,
    pub provenance_status: ProvenanceStatus,
    pub effective_severity: ConstraintSeverity,
    pub precedence_tier: RulePrecedenceTier,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledProjectSpecContract {
    pub tenant_id: String,
    pub project_id: String,
    pub declared_modes: Vec<DeclaredDisplayMode>,
    pub asset_variant_matrix: BTreeMap<String, Vec<ModeAssetRequirement>>,
    pub semantic_token_contract: SemanticTokenContract,
    pub locked_receipts: Vec<LockedReceiptRule>,
    pub required_view_states: Vec<String>,
    pub interaction_contract: InteractionStateContract,
    pub active_waivers: Vec<ActiveDesignWaiver>,
    pub active_waivers_sha256: String,
    pub target_personas: Vec<String>,
    pub rules: Vec<CompiledRuleEntry>,
    pub compiled_at: i64,
}

impl CompiledProjectSpecContract {
    /// Produces canonical deterministic `constraints_json` embedding `declaredModes` and
    /// `activeWaiversSha256` so passing it into `html_forge::visual_qc::compute_layout_sha1`
    /// invalidates cached QC verdicts immediately whenever modes or waivers mutate.
    pub fn to_qc_constraints_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".to_string())
    }
}

#[derive(Debug, Clone, Default)]
pub struct SpecCompileInput {
    pub tenant_id: String,
    pub project_id: String,
    /// Map keyed by canonical filename (`01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`).
    pub spec_documents: BTreeMap<String, String>,
    pub brand_assets: Vec<ModeAssetRequirement>,
    pub active_waivers: Vec<ActiveDesignWaiver>,
    pub registered_fx_kinds: Vec<String>,
    pub explicit_declared_modes: Vec<DeclaredDisplayMode>,
    pub compiled_at: i64,
}

/// Maps `ProvenanceStatus` strictly to effective enforcement severity (Story 17.3 AC-03).
pub fn severity_for_provenance(status: ProvenanceStatus) -> ConstraintSeverity {
    match status {
        ProvenanceStatus::Confirmed => ConstraintSeverity::Blocker,
        ProvenanceStatus::Inferred => ConstraintSeverity::Warn,
        ProvenanceStatus::Missing => ConstraintSeverity::Info,
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Computes a canonical deterministic SHA-256 digest over all `ACTIVE` waivers for `(tenant_id, project_id)`.
pub fn compute_active_waivers_sha256(waivers: &[ActiveDesignWaiver]) -> String {
    let mut active: Vec<&ActiveDesignWaiver> = waivers
        .iter()
        .filter(|w| w.status.eq_ignore_ascii_case("ACTIVE"))
        .collect();
    active.sort_by(|a, b| {
        a.screen_id
            .cmp(&b.screen_id)
            .then_with(|| a.element_ff_id.cmp(&b.element_ff_id))
            .then_with(|| a.patch_sha256.cmp(&b.patch_sha256))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut hasher = Sha256::new();
    for w in active {
        let mut codes = w.exempted_rule_codes.clone();
        codes.sort();
        codes.dedup();
        hasher.update(w.id.as_bytes());
        hasher.update(b"|");
        hasher.update(w.screen_id.as_bytes());
        hasher.update(b"|");
        hasher.update(w.element_ff_id.as_bytes());
        hasher.update(b"|");
        hasher.update(w.patch_sha256.as_bytes());
        hasher.update(b"|");
        hasher.update(codes.join(",").as_bytes());
        hasher.update(b"\n");
    }
    format!("{:x}", hasher.finalize())
}

fn infer_doc_provenance(markdown: Option<&str>) -> ProvenanceStatus {
    let Some(md) = markdown.map(str::trim).filter(|s| !s.is_empty()) else {
        return ProvenanceStatus::Missing;
    };
    if md.contains("[CONFIRMED]") {
        ProvenanceStatus::Confirmed
    } else if md.contains("[INFERRED]") || md.contains("[AGENT_INFERRED]") {
        ProvenanceStatus::Inferred
    } else if md.contains("[MISSING]") && !md.contains("## ") {
        ProvenanceStatus::Missing
    } else {
        // Explicit user/spec markdown content without unresolved `[MISSING]` markers
        ProvenanceStatus::Inferred
    }
}

fn is_valid_mode_slug(raw: &str) -> bool {
    let b = raw.as_bytes();
    !b.is_empty()
        && b.len() <= 32
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn extract_backtick_tokens(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = line;
    while let Some(start) = rest.find('`') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('`') else {
            break;
        };
        let tok = after[..end].trim();
        if !tok.is_empty() {
            out.push(tok.to_string());
        }
        rest = &after[end + 1..];
    }
    out
}

fn parse_declared_modes_from_specs(
    brand_md: Option<&str>,
    tokens_md: Option<&str>,
    brand_assets: &[ModeAssetRequirement],
    explicit_modes: &[DeclaredDisplayMode],
) -> Vec<DeclaredDisplayMode> {
    if !explicit_modes.is_empty() {
        return explicit_modes.to_vec();
    }

    let mut ordered: BTreeMap<String, DeclaredDisplayMode> = BTreeMap::new();
    let brand_prov = infer_doc_provenance(brand_md);
    let tokens_prov = infer_doc_provenance(tokens_md);

    // 1. Parse `- **Theme Modes:** warm, dim, night, low-chroma` or `Declared Modes:` in 02_BRAND_IDENTITY.md
    if let Some(md) = brand_md {
        for line in md.lines() {
            let trimmed = line.trim();
            let lower = trimmed.to_ascii_lowercase();
            let line_prov = if trimmed.contains("[CONFIRMED]") {
                ProvenanceStatus::Confirmed
            } else {
                brand_prov
            };
            if lower.contains("theme modes:")
                || lower.contains("declared modes:")
                || lower.contains("display modes:")
            {
                let after_colon = trimmed
                    .split_once(':')
                    .map(|(_, rhs)| rhs)
                    .unwrap_or("")
                    .replace("[CONFIRMED]", "")
                    .replace("[INFERRED]", "")
                    .replace("**", "");
                for part in after_colon.split([',', '|', '/']) {
                    let slug = part.trim().trim_matches('`').trim().to_ascii_lowercase();
                    if is_valid_mode_slug(&slug) {
                        ordered
                            .entry(slug.clone())
                            .or_insert_with(|| DeclaredDisplayMode {
                                mode_id: slug.clone(),
                                label: slug.clone(),
                                contrast_floor_bps: default_contrast_floor_bps(),
                                surface_token: None,
                                text_token: None,
                                provenance: line_prov,
                            });
                    }
                }
            }
        }
    }

    // 2. Parse `## Mode `<mode_id>`` sections in 04_DESIGN_TOKENS.md
    if let Some(md) = tokens_md {
        let mut current_mode: Option<String> = None;
        for line in md.lines() {
            let trimmed = line.trim();
            let lower = trimmed.to_ascii_lowercase();
            if trimmed.starts_with("## ") && lower.contains("mode") {
                let found = extract_backtick_tokens(trimmed)
                    .into_iter()
                    .find(|t| is_valid_mode_slug(&t.to_ascii_lowercase()))
                    .map(|t| t.to_ascii_lowercase());
                if let Some(slug) = found {
                    let prov = if trimmed.contains("[CONFIRMED]") {
                        ProvenanceStatus::Confirmed
                    } else {
                        tokens_prov
                    };
                    let entry =
                        ordered
                            .entry(slug.clone())
                            .or_insert_with(|| DeclaredDisplayMode {
                                mode_id: slug.clone(),
                                label: slug.clone(),
                                contrast_floor_bps: default_contrast_floor_bps(),
                                surface_token: None,
                                text_token: None,
                                provenance: prov,
                            });
                    if prov == ProvenanceStatus::Confirmed {
                        entry.provenance = ProvenanceStatus::Confirmed;
                    }
                    current_mode = Some(slug);
                } else {
                    current_mode = None;
                }
                continue;
            }
            if let Some(ref mode_slug) = current_mode {
                let toks = extract_backtick_tokens(trimmed);
                if toks.len() >= 2 {
                    if let Some(m) = ordered.get_mut(mode_slug) {
                        if toks[0] == "--bg-surface" {
                            m.surface_token = Some(toks[1].clone());
                        } else if toks[0] == "--text-primary" {
                            m.text_token = Some(toks[1].clone());
                        }
                    }
                }
            }
        }
    }

    // 3. Include any display modes declared via ingested V43 project_brand_assets
    for asset in brand_assets {
        let slug = asset.display_mode_id.trim().to_ascii_lowercase();
        if is_valid_mode_slug(&slug) {
            let entry = ordered
                .entry(slug.clone())
                .or_insert_with(|| DeclaredDisplayMode {
                    mode_id: slug.clone(),
                    label: slug.clone(),
                    contrast_floor_bps: default_contrast_floor_bps(),
                    surface_token: None,
                    text_token: None,
                    provenance: asset.provenance,
                });
            if asset.provenance == ProvenanceStatus::Confirmed {
                entry.provenance = ProvenanceStatus::Confirmed;
            }
        }
    }

    ordered.into_values().collect()
}

fn parse_semantic_token_contract(
    tokens_md: Option<&str>,
    component_md: Option<&str>,
) -> SemanticTokenContract {
    let prov = infer_doc_provenance(tokens_md);
    let mut allowed_vars = BTreeSet::new();
    let mut fonts = BTreeSet::new();
    let mut forbid_tailwind = false;
    let mut forbid_raw_hex = false;
    let mut icon_library = None;

    if let Some(md) = tokens_md {
        let lower = md.to_ascii_lowercase();
        if lower.contains("forbid_tailwind")
            || lower.contains("ban_tailwind")
            || lower.contains("no tailwind")
        {
            forbid_tailwind = true;
        }
        if lower.contains("forbid_raw_hex")
            || lower.contains("ban_inline_hex")
            || lower.contains("no raw hex")
            || lower.contains("semantic css variables")
        {
            forbid_raw_hex = true;
        }
        for line in md.lines() {
            for tok in extract_backtick_tokens(line) {
                if tok.starts_with("--") && tok.len() <= 64 {
                    allowed_vars.insert(tok);
                }
            }
            let l = line.to_ascii_lowercase();
            if l.contains("font") && line.contains('`') {
                for tok in extract_backtick_tokens(line) {
                    if !tok.starts_with("--") && !tok.starts_with('#') && tok.len() <= 80 {
                        fonts.insert(tok);
                    }
                }
            }
        }
    }

    if let Some(md) = component_md {
        let lower = md.to_ascii_lowercase();
        if lower.contains("cowok-ai-icon-sprite") || lower.contains("brandicon") {
            icon_library = Some("BrandIcon".to_string());
        } else if lower.contains("lucide") {
            icon_library = Some("lucide".to_string());
        }
    }

    SemanticTokenContract {
        allowed_css_vars: allowed_vars.into_iter().collect(),
        forbid_tailwind,
        forbid_raw_hex,
        min_contrast_bps: default_contrast_floor_bps(),
        typography_fonts: fonts.into_iter().collect(),
        icon_library,
        provenance: prov,
    }
}

fn parse_locked_receipts(qa_md: Option<&str>, ux_flow_md: Option<&str>) -> Vec<LockedReceiptRule> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for (spec_key, md_opt) in [
        (CanonicalSpecKey::QA_ACCEPTANCE.as_str(), qa_md),
        (CanonicalSpecKey::UX_FLOW.as_str(), ux_flow_md),
    ] {
        let Some(md) = md_opt else { continue };
        let doc_prov = infer_doc_provenance(Some(md));
        for line in md.lines() {
            let trimmed = line.trim();
            let lower = trimmed.to_ascii_lowercase();
            if lower.contains("lock") || lower.contains("data-ff-id") || lower.contains("ff-") {
                for tok in extract_backtick_tokens(trimmed) {
                    if tok.starts_with("ff-") && seen.insert(tok.clone()) {
                        let prov = if trimmed.contains("[CONFIRMED]") {
                            ProvenanceStatus::Confirmed
                        } else {
                            doc_prov
                        };
                        out.push(LockedReceiptRule {
                            ff_id: tok,
                            locked_properties: vec!["presence".to_string()],
                            source_spec_key: spec_key.to_string(),
                            provenance: prov,
                        });
                    }
                }
            }
        }
    }
    out
}

fn parse_interaction_and_data_contract(
    interaction_md: Option<&str>,
    data_md: Option<&str>,
    registered_fx_kinds: &[String],
) -> InteractionStateContract {
    let mut fx = BTreeSet::new();
    for k in registered_fx_kinds {
        if !k.trim().is_empty() {
            fx.insert(k.trim().to_string());
        }
    }
    let mut required_view_states = BTreeSet::new();
    for s in ["DEFAULT", "LOADING", "EMPTY", "ERROR"] {
        required_view_states.insert(s.to_string());
    }
    let mut required_data_fields = BTreeSet::new();

    if let Some(md) = interaction_md {
        for line in md.lines() {
            let lower = line.to_ascii_lowercase();
            if lower.contains("motion") || lower.contains("fx") || lower.contains("interaction") {
                for tok in extract_backtick_tokens(line) {
                    if !tok.starts_with("--") && !tok.starts_with("ff-") && tok.len() <= 48 {
                        fx.insert(tok);
                    }
                }
            }
        }
    }

    if let Some(md) = data_md {
        for line in md.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("- `") || trimmed.contains("ViewModel") {
                for tok in extract_backtick_tokens(trimmed) {
                    if tok.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && tok.len() <= 64
                    {
                        required_data_fields.insert(tok);
                    }
                }
            }
        }
    }

    let prov = match (
        infer_doc_provenance(interaction_md),
        infer_doc_provenance(data_md),
    ) {
        (ProvenanceStatus::Confirmed, _) | (_, ProvenanceStatus::Confirmed) => {
            ProvenanceStatus::Confirmed
        }
        (ProvenanceStatus::Inferred, _) | (_, ProvenanceStatus::Inferred) => {
            ProvenanceStatus::Inferred
        }
        _ => ProvenanceStatus::Missing,
    };

    InteractionStateContract {
        registered_fx_kinds: fx.into_iter().collect(),
        required_view_states: required_view_states.into_iter().collect(),
        required_data_fields: required_data_fields.into_iter().collect(),
        provenance: prov,
    }
}

fn parse_target_persona_names(brief_md: Option<&str>) -> Vec<String> {
    let Some(md) = brief_md else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut in_section = false;
    for line in md.lines() {
        let trimmed = line.trim();
        let lower = trimmed.to_ascii_lowercase();
        if trimmed.starts_with('#') {
            in_section = lower.contains("persona") || lower.contains("target user");
            continue;
        }
        if (in_section && (trimmed.starts_with('-') || trimmed.starts_with('*')))
            || lower.contains("persona:")
        {
            let clean = trimmed
                .trim_start_matches(|c: char| c == '-' || c == '*' || c.is_whitespace())
                .replace("[CONFIRMED]", "")
                .replace("[INFERRED]", "")
                .replace("[AGENT_INFERRED]", "")
                .replace("**", "");
            let name = clean
                .split_once(':')
                .map(|(lhs, _)| lhs)
                .unwrap_or(&clean)
                .trim();
            if !name.is_empty() {
                out.push(name.chars().take(80).collect());
            }
        }
    }
    out
}

/// Deterministic Spec-to-Constraint Compiler (`R31..R36`).
pub struct SpecConstraintCompiler;

impl SpecConstraintCompiler {
    /// Compiles 01..09 Living Specs + Brand Asset Matrix + Active Waivers into `CompiledProjectSpecContract` in `<1ms`.
    pub fn compile_from_inputs(input: &SpecCompileInput) -> CompiledProjectSpecContract {
        let get_doc = |key: CanonicalSpecKey| -> Option<&str> {
            input
                .spec_documents
                .get(key.as_str())
                .or_else(|| input.spec_documents.get(key.hidden_spec_key()))
                .or_else(|| input.spec_documents.get(key.legacy_alias()))
                .map(String::as_str)
        };

        let brief_md = get_doc(CanonicalSpecKey::PRODUCT_BRIEF);
        let brand_md = get_doc(CanonicalSpecKey::BRAND_IDENTITY);
        let ux_flow_md = get_doc(CanonicalSpecKey::UX_FLOW);
        let tokens_md = get_doc(CanonicalSpecKey::DESIGN_TOKENS);
        let data_md = get_doc(CanonicalSpecKey::DATA_CONTRACT);
        let component_md = get_doc(CanonicalSpecKey::COMPONENT_REGISTRY);
        let interaction_md = get_doc(CanonicalSpecKey::INTERACTION_STATES);
        let qa_md = get_doc(CanonicalSpecKey::QA_ACCEPTANCE);

        let declared_modes = parse_declared_modes_from_specs(
            brand_md,
            tokens_md,
            &input.brand_assets,
            &input.explicit_declared_modes,
        );

        let mut asset_variant_matrix: BTreeMap<String, Vec<ModeAssetRequirement>> = BTreeMap::new();
        for mode in &declared_modes {
            asset_variant_matrix
                .entry(mode.mode_id.clone())
                .or_default();
        }
        for asset in &input.brand_assets {
            asset_variant_matrix
                .entry(asset.display_mode_id.to_ascii_lowercase())
                .or_default()
                .push(asset.clone());
        }

        let semantic_token_contract = parse_semantic_token_contract(tokens_md, component_md);
        let locked_receipts = parse_locked_receipts(qa_md, ux_flow_md);
        let interaction_contract = parse_interaction_and_data_contract(
            interaction_md,
            data_md,
            &input.registered_fx_kinds,
        );
        let required_view_states = interaction_contract.required_view_states.clone();
        let target_personas = parse_target_persona_names(brief_md);

        let active_waivers: Vec<ActiveDesignWaiver> = input
            .active_waivers
            .iter()
            .filter(|w| w.status.eq_ignore_ascii_case("ACTIVE"))
            .cloned()
            .collect();
        let active_waivers_sha256 = compute_active_waivers_sha256(&active_waivers);

        // Compile R31..R36 with strict ProvenanceStatus gating
        let brand_prov = infer_doc_provenance(brand_md);
        let r31_prov = if input
            .brand_assets
            .iter()
            .any(|a| a.provenance == ProvenanceStatus::Confirmed)
            || brand_prov == ProvenanceStatus::Confirmed
        {
            ProvenanceStatus::Confirmed
        } else if !input.brand_assets.is_empty() || brand_prov == ProvenanceStatus::Inferred {
            ProvenanceStatus::Inferred
        } else {
            ProvenanceStatus::Missing
        };

        let r32_prov = semantic_token_contract.provenance;
        let r33_prov = match (
            infer_doc_provenance(tokens_md),
            infer_doc_provenance(component_md),
        ) {
            (ProvenanceStatus::Confirmed, _) | (_, ProvenanceStatus::Confirmed) => {
                ProvenanceStatus::Confirmed
            }
            (ProvenanceStatus::Inferred, _) | (_, ProvenanceStatus::Inferred) => {
                ProvenanceStatus::Inferred
            }
            _ => ProvenanceStatus::Missing,
        };
        let qa_prov = infer_doc_provenance(qa_md);
        let ux_prov = infer_doc_provenance(ux_flow_md);
        let r34_prov = if locked_receipts
            .iter()
            .any(|r| r.provenance == ProvenanceStatus::Confirmed)
            || qa_prov == ProvenanceStatus::Confirmed
        {
            ProvenanceStatus::Confirmed
        } else if !locked_receipts.is_empty()
            || qa_prov == ProvenanceStatus::Inferred
            || ux_prov == ProvenanceStatus::Inferred
        {
            ProvenanceStatus::Inferred
        } else {
            ProvenanceStatus::Missing
        };
        let interaction_prov = infer_doc_provenance(interaction_md);
        let r35_prov = if !interaction_contract.registered_fx_kinds.is_empty()
            && interaction_prov == ProvenanceStatus::Confirmed
        {
            ProvenanceStatus::Confirmed
        } else if interaction_prov == ProvenanceStatus::Inferred
            || !interaction_contract.registered_fx_kinds.is_empty()
        {
            ProvenanceStatus::Inferred
        } else {
            ProvenanceStatus::Missing
        };
        let r36_prov = interaction_contract.provenance;

        let make_rule = |code: &str,
                         key: CanonicalSpecKey,
                         md_opt: Option<&str>,
                         prov: ProvenanceStatus,
                         tier: RulePrecedenceTier,
                         summary: String|
         -> CompiledRuleEntry {
            CompiledRuleEntry {
                rule_code: code.to_string(),
                source_spec_key: key.as_str().to_string(),
                source_spec_sha256: sha256_hex(md_opt.unwrap_or("").as_bytes()),
                provenance_status: prov,
                effective_severity: severity_for_provenance(prov),
                precedence_tier: tier,
                summary,
            }
        };

        let tier_for = |prov: ProvenanceStatus, is_locked: bool| -> RulePrecedenceTier {
            if prov == ProvenanceStatus::Confirmed {
                RulePrecedenceTier::ConfirmedProjectSpecSsot
            } else if is_locked {
                RulePrecedenceTier::UserLockedReceipt
            } else {
                RulePrecedenceTier::CreativeDirectionBaseline
            }
        };

        let rules = vec![
            make_rule(
                "R31",
                CanonicalSpecKey::BRAND_IDENTITY,
                brand_md,
                r31_prov,
                tier_for(r31_prov, false),
                format!(
                    "Brand asset matrix parity across {} declared display mode(s)",
                    declared_modes.len()
                ),
            ),
            make_rule(
                "R32",
                CanonicalSpecKey::DESIGN_TOKENS,
                tokens_md,
                r32_prov,
                tier_for(r32_prov, false),
                format!(
                    "Semantic token & contrast contract across {} mode(s) ({} vars, forbidRawHex={}, forbidTailwind={})",
                    declared_modes.len(),
                    semantic_token_contract.allowed_css_vars.len(),
                    semantic_token_contract.forbid_raw_hex,
                    semantic_token_contract.forbid_tailwind
                ),
            ),
            make_rule(
                "R33",
                CanonicalSpecKey::COMPONENT_REGISTRY,
                component_md,
                r33_prov,
                tier_for(r33_prov, false),
                format!(
                    "Typography ({} font stacks) & component registry parity",
                    semantic_token_contract.typography_fonts.len()
                ),
            ),
            make_rule(
                "R34",
                CanonicalSpecKey::QA_ACCEPTANCE,
                qa_md,
                r34_prov,
                tier_for(r34_prov, !locked_receipts.is_empty()),
                format!(
                    "Locked receipt & UX flow parity ({} locked [data-ff-id] element(s))",
                    locked_receipts.len()
                ),
            ),
            make_rule(
                "R35",
                CanonicalSpecKey::INTERACTION_STATES,
                interaction_md,
                r35_prov,
                tier_for(r35_prov, false),
                format!(
                    "Interaction & Multi-FX contract ({} registered effect kind(s))",
                    interaction_contract.registered_fx_kinds.len()
                ),
            ),
            make_rule(
                "R36",
                CanonicalSpecKey::DATA_CONTRACT,
                data_md,
                r36_prov,
                tier_for(r36_prov, false),
                format!(
                    "View-state & FE data contract parity ({} states, {} fields)",
                    required_view_states.len(),
                    interaction_contract.required_data_fields.len()
                ),
            ),
        ];

        CompiledProjectSpecContract {
            tenant_id: input.tenant_id.clone(),
            project_id: input.project_id.clone(),
            declared_modes,
            asset_variant_matrix,
            semantic_token_contract,
            locked_receipts,
            required_view_states,
            interaction_contract,
            active_waivers,
            active_waivers_sha256,
            target_personas,
            rules,
            compiled_at: input.compiled_at,
        }
    }

    /// Compiles and persists `R31..R36` into `V43 compiled_spec_constraints` inside a
    /// `TransactionBehavior::Immediate` SQLite transaction, scoped strictly by `(tenant_id, project_id)`.
    pub fn compile_and_persist(
        conn: &mut Connection,
        input: &SpecCompileInput,
    ) -> Result<CompiledProjectSpecContract, HarnessError> {
        let contract = Self::compile_from_inputs(input);
        let contract_json = contract.to_qc_constraints_json();

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| HarnessError::SqliteBusy {
                details: format!("compile_and_persist begin immediate failed: {e}"),
            })?;

        for rule in &contract.rules {
            let prov_str = match rule.provenance_status {
                ProvenanceStatus::Confirmed => "CONFIRMED",
                ProvenanceStatus::Inferred => "INFERRED",
                ProvenanceStatus::Missing => "MISSING",
            };
            tx.execute(
                "INSERT INTO compiled_spec_constraints (
                    id, tenant_id, project_id, rule_code, source_spec_key,
                    source_spec_sha256, provenance_status, effective_severity,
                    compiled_contract_json, compiled_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(tenant_id, project_id, rule_code) DO UPDATE SET
                    source_spec_key = excluded.source_spec_key,
                    source_spec_sha256 = excluded.source_spec_sha256,
                    provenance_status = excluded.provenance_status,
                    effective_severity = excluded.effective_severity,
                    compiled_contract_json = excluded.compiled_contract_json,
                    compiled_at = excluded.compiled_at",
                params![
                    Uuid::new_v4().to_string(),
                    contract.tenant_id,
                    contract.project_id,
                    rule.rule_code,
                    rule.source_spec_key,
                    rule.source_spec_sha256,
                    prov_str,
                    rule.effective_severity.as_str(),
                    contract_json,
                    contract.compiled_at,
                ],
            )
            .map_err(|e| HarnessError::SqliteBusy {
                details: format!(
                    "upsert compiled_spec_constraints {} failed: {e}",
                    rule.rule_code
                ),
            })?;
        }

        // Sync constraint_profiles if the project exists in `constraint_profiles`
        let profile_id_opt: Option<String> = tx
            .query_row(
                "SELECT id FROM constraint_profiles WHERE project_id = ?1 LIMIT 1",
                params![contract.project_id],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        if let Some(pid) = profile_id_opt {
            let _ = tx.execute(
                "UPDATE constraint_profiles SET forbid_tailwind = ?1, forbid_raw_hex = ?2, updated_at = ?3 WHERE id = ?4",
                params![
                    i64::from(contract.semantic_token_contract.forbid_tailwind),
                    i64::from(contract.semantic_token_contract.forbid_raw_hex),
                    contract.compiled_at,
                    pid,
                ],
            );
        }

        tx.commit().map_err(|e| HarnessError::SqliteBusy {
            details: format!("compile_and_persist commit failed: {e}"),
        })?;

        Ok(contract)
    }

    /// Reads `.cowok-design/specs/01..09_*.md` (with `V25 hidden_spec_documents` and legacy `product/specs/`
    /// read-compat fallbacks), `V43 project_brand_assets`, and `ACTIVE` `V43 design_exception_waivers`
    /// from SQLite WAL, compiles `R31..R36`, and persists the compiled contract atomically.
    pub fn compile_from_specs(
        conn: &mut Connection,
        workspace_root: &Path,
        tenant_id: &str,
        project_id: &str,
        explicit_declared_modes: Vec<DeclaredDisplayMode>,
        now_ms: i64,
    ) -> Result<CompiledProjectSpecContract, HarnessError> {
        let mut spec_documents: BTreeMap<String, String> = BTreeMap::new();

        // 1. Read V25 hidden_spec_documents (lowest priority if disk has newer confirmed specs)
        if let Ok(mut stmt) = conn.prepare(
            "SELECT spec_key, content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (raw_key, md) in rows.flatten() {
                    if let Ok(k) = CanonicalSpecKey::parse_hidden_key(&raw_key) {
                        if !md.trim().is_empty() {
                            spec_documents.insert(k.as_str().to_string(), md);
                        }
                    }
                }
            }
        }

        // 2. Read canonical `.cowok-design/specs/01..09_*.md` (and legacy `product/specs/` read-compat)
        // Rejecting any symlink files cleanly.
        let canon_specs_dir = workspace_root.join(".cowok-design").join("specs");
        let legacy_specs_dir = workspace_root.join("product").join("specs");
        for spec_key in CanonicalSpecKey::ALL {
            let canon_file = canon_specs_dir.join(spec_key.as_str());
            if let Ok(meta) = fs::symlink_metadata(&canon_file) {
                if !meta.file_type().is_symlink() && meta.file_type().is_file() {
                    if let Ok(content) = fs::read_to_string(&canon_file) {
                        if !content.trim().is_empty() {
                            spec_documents.insert(spec_key.as_str().to_string(), content);
                            continue;
                        }
                    }
                }
            }
            if !spec_documents.contains_key(spec_key.as_str()) {
                let legacy_file = legacy_specs_dir.join(spec_key.legacy_alias());
                if let Ok(meta) = fs::symlink_metadata(&legacy_file) {
                    if !meta.file_type().is_symlink() && meta.file_type().is_file() {
                        if let Ok(content) = fs::read_to_string(&legacy_file) {
                            if !content.trim().is_empty() {
                                spec_documents.insert(spec_key.as_str().to_string(), content);
                            }
                        }
                    }
                }
            }
        }

        // 3. Load V43 project_brand_assets scoped strictly by (tenant_id, project_id)
        let mut brand_assets = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT asset_slot, display_mode_id, relative_path, sha256_hex, provenance_status, constraints_json
             FROM project_brand_assets
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY display_mode_id ASC, asset_slot ASC",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            }) {
                for (slot, mode, rel_path, sha, prov_raw, cfg_raw) in rows.flatten() {
                    let cfg: serde_json::Value =
                        serde_json::from_str(&cfg_raw).unwrap_or(serde_json::Value::Null);
                    let min_clearspace_px = cfg
                        .get("minClearspacePx")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(8) as u32;
                    let min_width_px = cfg
                        .get("minWidthPx")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(24) as u32;
                    let provenance = match prov_raw.as_str() {
                        "CONFIRMED" => ProvenanceStatus::Confirmed,
                        "MISSING" => ProvenanceStatus::Missing,
                        _ => ProvenanceStatus::Inferred,
                    };
                    brand_assets.push(ModeAssetRequirement {
                        asset_slot: slot,
                        display_mode_id: mode,
                        sha256_hex: Some(sha),
                        relative_path: Some(rel_path),
                        min_clearspace_px,
                        min_width_px,
                        provenance,
                    });
                }
            }
        }

        // 4. Load ACTIVE V43 design_exception_waivers scoped strictly by (tenant_id, project_id)
        let mut active_waivers = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, screen_id, element_ff_id, exempted_rule_codes_json, conflict_summary,
                    user_note, patch_sha256, snapshot_id, status
             FROM design_exception_waivers
             WHERE tenant_id = ?1 AND project_id = ?2 AND status = 'ACTIVE'
             ORDER BY created_at ASC",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, String>(8)?,
                ))
            }) {
                for (id, screen_id, ff_id, codes_json, summary, note, patch_sha, snap_id, status) in
                    rows.flatten()
                {
                    let exempted_rule_codes: Vec<String> =
                        serde_json::from_str(&codes_json).unwrap_or_default();
                    active_waivers.push(ActiveDesignWaiver {
                        id,
                        screen_id,
                        element_ff_id: ff_id,
                        exempted_rule_codes,
                        conflict_summary: summary,
                        user_note: note,
                        patch_sha256: patch_sha,
                        snapshot_id: snap_id,
                        status,
                    });
                }
            }
        }

        // 5. Load registered V42 Multi-FX interaction kinds if V42 table is present
        let mut registered_fx_kinds = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT DISTINCT effect_kind FROM element_effect_bindings
             WHERE tenant_id = ?1 AND project_id = ?2",
        ) {
            if let Ok(rows) =
                stmt.query_map(params![tenant_id, project_id], |r| r.get::<_, String>(0))
            {
                for kind in rows.flatten() {
                    registered_fx_kinds.push(kind);
                }
            }
        }

        let compile_input = SpecCompileInput {
            tenant_id: tenant_id.to_string(),
            project_id: project_id.to_string(),
            spec_documents,
            brand_assets,
            active_waivers,
            registered_fx_kinds,
            explicit_declared_modes,
            compiled_at: now_ms,
        };

        Self::compile_and_persist(conn, &compile_input)
    }
}

/// Trait hook enabling Story 17.2 Project-Wide Sync or any daemon service to trigger
/// live `SpecConstraintCompiler` recompilation without circular crate dependencies.
pub trait SpecCompilerHook: Send + Sync {
    fn recompile_project_specs(
        &self,
        conn: &mut Connection,
        workspace_root: &Path,
        tenant_id: &str,
        project_id: &str,
        now_ms: i64,
    ) -> Result<CompiledProjectSpecContract, HarnessError>;
}

/// Production `SpecCompilerHook` implementation wired to `SpecConstraintCompiler::compile_from_specs`.
#[derive(Debug, Default, Clone, Copy)]
pub struct LiveSpecConstraintCompilerHook;

impl SpecCompilerHook for LiveSpecConstraintCompilerHook {
    fn recompile_project_specs(
        &self,
        conn: &mut Connection,
        workspace_root: &Path,
        tenant_id: &str,
        project_id: &str,
        now_ms: i64,
    ) -> Result<CompiledProjectSpecContract, HarnessError> {
        SpecConstraintCompiler::compile_from_specs(
            conn,
            workspace_root,
            tenant_id,
            project_id,
            Vec::new(),
            now_ms,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_v43_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("open memory");
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS project_brand_assets (
                id TEXT PRIMARY KEY NOT NULL,
                tenant_id TEXT NOT NULL DEFAULT 'default',
                project_id TEXT NOT NULL,
                asset_slot TEXT NOT NULL,
                display_mode_id TEXT NOT NULL,
                relative_path TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                byte_size BIGINT NOT NULL,
                sha256_hex TEXT NOT NULL,
                provenance_status TEXT NOT NULL DEFAULT 'CONFIRMED',
                constraints_json TEXT NOT NULL DEFAULT '{}',
                created_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL,
                UNIQUE(tenant_id, project_id, asset_slot, display_mode_id)
            );
            CREATE TABLE IF NOT EXISTS compiled_spec_constraints (
                id TEXT PRIMARY KEY NOT NULL,
                tenant_id TEXT NOT NULL DEFAULT 'default',
                project_id TEXT NOT NULL,
                rule_code TEXT NOT NULL CHECK (rule_code IN ('R31','R32','R33','R34','R35','R36')),
                source_spec_key TEXT NOT NULL,
                source_spec_sha256 TEXT NOT NULL,
                provenance_status TEXT NOT NULL CHECK (provenance_status IN ('CONFIRMED','INFERRED','MISSING')),
                effective_severity TEXT NOT NULL CHECK (effective_severity IN ('BLOCKER','WARN','INFO')),
                compiled_contract_json TEXT NOT NULL,
                compiled_at BIGINT NOT NULL,
                UNIQUE(tenant_id, project_id, rule_code)
            );
            CREATE TABLE IF NOT EXISTS design_exception_waivers (
                id TEXT PRIMARY KEY NOT NULL,
                tenant_id TEXT NOT NULL DEFAULT 'default',
                project_id TEXT NOT NULL,
                screen_id TEXT NOT NULL,
                element_ff_id TEXT NOT NULL,
                exempted_rule_codes_json TEXT NOT NULL,
                conflict_summary TEXT NOT NULL,
                user_note TEXT NOT NULL DEFAULT '',
                patch_sha256 TEXT NOT NULL,
                snapshot_id TEXT,
                status TEXT NOT NULL DEFAULT 'ACTIVE',
                created_by TEXT NOT NULL DEFAULT 'human',
                created_at BIGINT NOT NULL
            );",
        )
        .expect("ddl");
        conn
    }

    #[test]
    fn ut_17_3_spec_compiler_1mode_vs_4mode_isolation_and_provenance_gating() {
        let mut conn = setup_v43_conn();

        // Project A: 1-mode L0 (INFERRED / MISSING -> zero BLOCKERs!)
        let mut docs_a = BTreeMap::new();
        docs_a.insert(
            "02_BRAND_IDENTITY.md".to_string(),
            "# 02 · Brand\n- [INFERRED] **Theme Modes:** light\n".to_string(),
        );
        let input_a = SpecCompileInput {
            tenant_id: "tenant-a".to_string(),
            project_id: "proj-a".to_string(),
            spec_documents: docs_a,
            compiled_at: 1000,
            ..Default::default()
        };
        let contract_a =
            SpecConstraintCompiler::compile_and_persist(&mut conn, &input_a).expect("compile A");
        assert_eq!(contract_a.declared_modes.len(), 1);
        assert_eq!(contract_a.declared_modes[0].mode_id, "light");
        assert!(contract_a
            .rules
            .iter()
            .all(|r| r.effective_severity != ConstraintSeverity::Blocker));

        // Project B: 4-mode CONFIRMED (`warm, dim, night, low-chroma`)
        let mut docs_b = BTreeMap::new();
        docs_b.insert(
            "02_BRAND_IDENTITY.md".to_string(),
            "# 02 · Brand\n- [CONFIRMED] **Theme Modes:** warm, dim, night, low-chroma\n"
                .to_string(),
        );
        docs_b.insert(
            "04_DESIGN_TOKENS.md".to_string(),
            "# 04 · Design Tokens\n- [CONFIRMED] forbid_raw_hex forbid_tailwind\n\
             ## Mode `warm`\n- `--bg-surface`: `#FDFBF7`\n- `--text-primary`: `#1F1D1A`\n\
             ## Mode `dim`\n- `--bg-surface`: `#222631`\n- `--text-primary`: `#ECEEF2`\n\
             ## Mode `night`\n- `--bg-surface`: `#0B0F1A`\n- `--text-primary`: `#F1F5F9`\n\
             ## Mode `low-chroma`\n- `--bg-surface`: `#F4F4F5`\n- `--text-primary`: `#18181B`\n"
                .to_string(),
        );
        let input_b = SpecCompileInput {
            tenant_id: "tenant-b".to_string(),
            project_id: "proj-b".to_string(),
            spec_documents: docs_b,
            compiled_at: 2000,
            ..Default::default()
        };
        let contract_b =
            SpecConstraintCompiler::compile_and_persist(&mut conn, &input_b).expect("compile B");
        assert_eq!(contract_b.declared_modes.len(), 4);
        assert!(contract_b.semantic_token_contract.forbid_raw_hex);
        assert!(contract_b.semantic_token_contract.forbid_tailwind);
        let r31_b = contract_b
            .rules
            .iter()
            .find(|r| r.rule_code == "R31")
            .unwrap();
        let r32_b = contract_b
            .rules
            .iter()
            .find(|r| r.rule_code == "R32")
            .unwrap();
        assert_eq!(r31_b.effective_severity, ConstraintSeverity::Blocker);
        assert_eq!(r32_b.effective_severity, ConstraintSeverity::Blocker);

        // Verify strict project isolation in SQLite
        let count_a: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM compiled_spec_constraints WHERE tenant_id = 'tenant-a' AND project_id = 'proj-a'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let count_b: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM compiled_spec_constraints WHERE tenant_id = 'tenant-b' AND project_id = 'proj-b'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count_a, 6);
        assert_eq!(count_b, 6);
    }

    #[test]
    fn ut_17_3_waiver_sha256_changes_when_waivers_mutate() {
        let sha_empty = compute_active_waivers_sha256(&[]);
        let w1 = ActiveDesignWaiver {
            id: "w-1".to_string(),
            screen_id: "scr-home".to_string(),
            element_ff_id: "ff-hero-badge".to_string(),
            exempted_rule_codes: vec!["R32".to_string()],
            conflict_summary: "Intentional brand warm amber badge".to_string(),
            user_note: "Approved by brand lead".to_string(),
            patch_sha256: "a".repeat(64),
            snapshot_id: Some("SNAP-SYNC-001".to_string()),
            status: "ACTIVE".to_string(),
        };
        let sha_with_w1 = compute_active_waivers_sha256(std::slice::from_ref(&w1));
        assert_ne!(sha_empty, sha_with_w1);

        let mut revoked = w1;
        revoked.status = "REVOKED_BY_REVERT".to_string();
        assert_eq!(compute_active_waivers_sha256(&[revoked]), sha_empty);
    }
}
