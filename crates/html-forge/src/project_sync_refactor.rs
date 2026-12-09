// @story 17.2
// @implements AC-05 (Selective Multi-Screen Project Sync & Refactor, Locked Element Shield, OCC 409 Guard & Multi-Spec 01..09 Routing)
//! Deterministic 2-step Selective Project-Wide Sync & Multi-Screen `lol_html` AST Refactor engine.
//!
//! Guarantees:
//! - `<30ms` blast-radius preview (`preview_project_sync`)
//! - Strict `Locked Element Shield`: skips `LOCKED_RULE_RECEIPT` and `data-cowok-local-override="true"`
//! - 100% preservation of each screen's unique text, links, and chart/table numbers
//! - Per-project mutex lock + atomic temp-write/rename + OCC `409 SPEC_REVISION_CONFLICT`
//! - Forward-compatible `SpecCompilerHook` trait (`NoopSpecCompilerHook` in Story 17.2;
//!   upgraded to `SpecConstraintCompiler` R31..R36 in Story 17.3).

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::rc::Rc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use lol_html::html_content::ContentType;
use lol_html::{element, rewrite_str, RewriteStrSettings};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::oklch::contrast_ratio_hex;
use crate::patcher::{compute_sha256_hex, is_valid_ff_id, validate_and_scrub_css_tokens};

/// Forward-compatibility hook invoked after multi-spec SSOT updates succeed.
/// Story 17.2 binds `NoopSpecCompilerHook`; Story 17.3 binds `SpecConstraintCompiler`.
pub trait SpecCompilerHook: Send + Sync {
    fn on_specs_synced(
        &self,
        project_id: &str,
        updated_spec_keys: &[String],
    ) -> Result<Vec<String>, String>;
}

#[derive(Debug, Default, Clone, Copy)]
pub struct NoopSpecCompilerHook;

impl SpecCompilerHook for NoopSpecCompilerHook {
    fn on_specs_synced(
        &self,
        _project_id: &str,
        _updated_spec_keys: &[String],
    ) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncChangeCategory {
    ColorTokens,
    TypographyScale,
    RadiusAndSurface,
    DensityRhythm,
    ComponentVariantOrIcon,
    MotionOrMicroFx,
    AppShellLock,
    BrandAsset,
    SharedDataSchema,
}

impl SyncChangeCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ColorTokens => "color_tokens",
            Self::TypographyScale => "typography_scale",
            Self::RadiusAndSurface => "radius_and_surface",
            Self::DensityRhythm => "density_rhythm",
            Self::ComponentVariantOrIcon => "component_variant_or_icon",
            Self::MotionOrMicroFx => "motion_or_micro_fx",
            Self::AppShellLock => "app_shell_lock",
            Self::BrandAsset => "brand_asset",
            Self::SharedDataSchema => "shared_data_schema",
        }
    }

    pub fn is_root_token_category(self) -> bool {
        matches!(
            self,
            Self::ColorTokens
                | Self::TypographyScale
                | Self::RadiusAndSurface
                | Self::DensityRhythm
        )
    }

    pub fn summary_key(self) -> &'static str {
        match self {
            Self::ColorTokens => "editPlane.sync.categories.colorTokens",
            Self::TypographyScale => "editPlane.sync.categories.typographyScale",
            Self::RadiusAndSurface => "editPlane.sync.categories.radiusAndSurface",
            Self::DensityRhythm => "editPlane.sync.categories.densityRhythm",
            Self::ComponentVariantOrIcon => "editPlane.sync.categories.componentVariantOrIcon",
            Self::MotionOrMicroFx => "editPlane.sync.categories.motionOrMicroFx",
            Self::AppShellLock => "editPlane.sync.categories.appShellLock",
            Self::BrandAsset => "editPlane.sync.categories.brandAsset",
            Self::SharedDataSchema => "editPlane.sync.categories.sharedDataSchema",
        }
    }
}

/// Deterministic Multi-Spec SSOT Router mapping each change category to its canonical
/// `.cowok-design/specs/01..09_*.md` files and machine-readable artifacts.
pub struct SpecSyncRouter;

impl SpecSyncRouter {
    pub fn target_spec_keys(category: SyncChangeCategory) -> Vec<String> {
        let keys: &[&str] = match category {
            SyncChangeCategory::ColorTokens => &["04_DESIGN_TOKENS", "02_BRAND_IDENTITY"],
            SyncChangeCategory::TypographyScale
            | SyncChangeCategory::RadiusAndSurface
            | SyncChangeCategory::DensityRhythm => &["04_DESIGN_TOKENS", "07_COMPONENT_REGISTRY"],
            SyncChangeCategory::ComponentVariantOrIcon => {
                &["07_COMPONENT_REGISTRY", "05_SCREEN_SPECS"]
            }
            SyncChangeCategory::MotionOrMicroFx => {
                &["08_INTERACTION_STATES", "07_COMPONENT_REGISTRY"]
            }
            SyncChangeCategory::AppShellLock => {
                &["03_UX_FLOW", "07_COMPONENT_REGISTRY", "05_SCREEN_SPECS"]
            }
            SyncChangeCategory::BrandAsset => &["02_BRAND_IDENTITY", "05_SCREEN_SPECS"],
            SyncChangeCategory::SharedDataSchema => &["06_DATA_CONTRACT", "05_SCREEN_SPECS"],
        };
        keys.iter().map(|s| (*s).to_string()).collect()
    }

    pub fn generated_artifacts(category: SyncChangeCategory) -> Vec<String> {
        let items: &[&str] = match category {
            SyncChangeCategory::ColorTokens
            | SyncChangeCategory::TypographyScale
            | SyncChangeCategory::RadiusAndSurface
            | SyncChangeCategory::DensityRhythm => &["DESIGN_TOKENS.css", "DESIGN_TOKENS.json"],
            SyncChangeCategory::ComponentVariantOrIcon => &["icon-manifest.json", "UX_PATTERNS.md"],
            SyncChangeCategory::MotionOrMicroFx => &["V42:project_custom_materials"],
            SyncChangeCategory::AppShellLock => &["USERFLOW_E2E.md"],
            SyncChangeCategory::BrandAsset => &["brand-assets-manifest.json"],
            SyncChangeCategory::SharedDataSchema => &["fe-data-contract.ts"],
        };
        items.iter().map(|s| (*s).to_string()).collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSyncChange {
    pub item_id: String,
    pub category: SyncChangeCategory,
    #[serde(default)]
    pub selector_role: String,
    #[serde(default)]
    pub before_value: String,
    #[serde(default)]
    pub after_value: String,
    #[serde(default)]
    pub patch_payload: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSyncScreenInput {
    pub screen_id: String,
    pub screen_title: String,
    pub ast_revision: i64,
    pub html: String,
    #[serde(default)]
    pub locked_ff_ids: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum LockedSkipReason {
    LockedRuleReceipt,
    LocalOverride,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AffectedScreenSummary {
    pub screen_id: String,
    pub screen_title: String,
    pub matched_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedLockedElement {
    pub screen_id: String,
    pub element_ff_id: String,
    pub reason: LockedSkipReason,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreviewItem {
    pub item_id: String,
    pub category: SyncChangeCategory,
    pub summary_key: String,
    pub before_value: String,
    pub after_value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wcag_contrast_ratio: Option<f64>,
    pub default_checked: bool,
    pub affected_screens: Vec<AffectedScreenSummary>,
    pub affected_element_count: usize,
    pub skipped_locked_elements: Vec<SkippedLockedElement>,
    pub target_spec_keys: Vec<String>,
    pub generated_artifacts: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSyncPreviewResult {
    pub current_spec_revision: i64,
    #[serde(default)]
    pub screen_ast_revisions: BTreeMap<String, i64>,
    pub sync_items: Vec<SyncPreviewItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncDecisionTier {
    Local,
    Reference,
    Promoted,
}

fn default_applies_to_all() -> Vec<String> {
    vec!["all".to_string()]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncItemDecision {
    pub item_id: String,
    pub tier: SyncDecisionTier,
    #[serde(default = "default_applies_to_all")]
    pub applies_to: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternLibrarySyncUpdate {
    pub item_id: String,
    pub pattern_slug: String,
    pub enforcement: String,
    pub applies_to: Vec<String>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteProjectSyncInput {
    pub project_id: String,
    pub source_screen_id: String,
    pub source_ff_id: String,
    pub current_spec_revision: i64,
    pub expected_spec_revision: i64,
    #[serde(default)]
    pub screen_ast_revisions: BTreeMap<String, i64>,
    pub pending_changes: Vec<PendingSyncChange>,
    pub checked_item_ids: Vec<String>,
    pub unchecked_local_item_ids: Vec<String>,
    #[serde(default)]
    pub item_decisions: Vec<SyncItemDecision>,
    #[serde(default)]
    pub local_waiver_note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefactoredScreenOutput {
    pub screen_id: String,
    pub previous_ast_revision: i64,
    pub next_ast_revision: i64,
    pub base_sha256: String,
    pub result_sha256: String,
    pub html: String,
    pub modified_elements: usize,
    pub skipped_locked_elements: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSyncExecutionResult {
    pub refactored_screens: Vec<RefactoredScreenOutput>,
    pub updated_spec_keys: Vec<String>,
    pub spec_markdown_sections: BTreeMap<String, String>,
    pub refactored_screens_count: usize,
    pub refactored_elements_count: usize,
    pub skipped_locked_count: usize,
    pub local_only_count: usize,
    #[serde(default)]
    pub reference_only_count: usize,
    #[serde(default)]
    pub pattern_library_updates: Vec<PatternLibrarySyncUpdate>,
    pub compiler_hook_notes: Vec<String>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProjectSyncError {
    #[error("SPEC_REVISION_CONFLICT: {reason}")]
    SpecRevisionConflict {
        reason: String,
        expected_revision: i64,
        actual_revision: i64,
    },
    #[error("VALIDATION_ERROR: {0}")]
    Validation(String),
    #[error("CSS_SECURITY_BLOCKED: {0}")]
    UnsafeCss(String),
    #[error("HTML_REWRITE_ERROR: {0}")]
    HtmlRewrite(String),
    #[error("COMPILER_HOOK_ERROR: {0}")]
    CompilerHook(String),
    #[error("ATOMIC_IO_ERROR: {0}")]
    AtomicIo(String),
}

impl ProjectSyncError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::SpecRevisionConflict { .. } => "SPEC_REVISION_CONFLICT",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::UnsafeCss(_) => "CSS_SECURITY_BLOCKED",
            Self::HtmlRewrite(_) => "HTML_REWRITE_ERROR",
            Self::CompilerHook(_) => "COMPILER_HOOK_ERROR",
            Self::AtomicIo(_) => "ATOMIC_IO_ERROR",
        }
    }
}

/// Returns a per-project mutex so concurrent project-sync executions
/// against the same `project_id` serialize cleanly without partial writes.
/// Callers holding this guard MUST invoke `execute_project_sync_unlocked` (never `execute_project_sync`)
/// to avoid self-deadlock on the non-reentrant `std::sync::Mutex`.
pub fn project_sync_mutex(project_id: &str) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let table = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = table.lock().unwrap_or_else(|p| p.into_inner());
    Arc::clone(
        guard
            .entry(project_id.trim().to_string())
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

/// Atomically writes `bytes` to `dir/file_name` using temp-file write + `sync_all()` + `rename()`.
pub fn atomic_write_file_rename(
    dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<(), ProjectSyncError> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains('\0')
        || file_name == "."
        || file_name == ".."
    {
        return Err(ProjectSyncError::Validation(format!(
            "Unsafe target file name '{file_name}'"
        )));
    }
    fs::create_dir_all(dir)
        .map_err(|e| ProjectSyncError::AtomicIo(format!("create_dir_all failed: {e}")))?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_name = format!(".{file_name}.tmp.{}.{nanos}", std::process::id());
    let tmp_path = dir.join(&tmp_name);
    let final_path = dir.join(file_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(ProjectSyncError::AtomicIo(format!(
            "atomic temp write failed: {e}"
        )));
    }
    if let Err(e) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ProjectSyncError::AtomicIo(format!(
            "atomic rename failed: {e}"
        )));
    }
    Ok(())
}

fn element_matches_selector_role(
    el: &lol_html::html_content::Element<'_, '_>,
    selector_role: &str,
) -> bool {
    let target = selector_role.trim().to_ascii_lowercase();
    if target.is_empty() {
        return false;
    }
    for attr in [
        "data-cowok-role",
        "data-cowok-archetype",
        "data-cowok-shell",
        "data-component-kind",
    ] {
        if let Some(val) = el.get_attribute(attr) {
            if val.trim().eq_ignore_ascii_case(&target) {
                return true;
            }
        }
    }
    false
}

fn infer_wcag_contrast_ratio(change: &PendingSyncChange) -> Option<f64> {
    let obj = change.patch_payload.as_object()?;
    let fg = obj
        .get("textHex")
        .or_else(|| obj.get("fgHex"))
        .and_then(|v| v.as_str())?;
    let bg = obj
        .get("bgHex")
        .or_else(|| obj.get("surfaceHex"))
        .and_then(|v| v.as_str())?;
    contrast_ratio_hex(fg, bg)
        .ok()
        .map(|r| (r * 100.0).round() / 100.0)
}

/// Step A Dry-Run Blast-Radius Analyzer (`<30ms`).
/// Scans all project screens to report matched elements, locked elements that will be skipped,
/// target `01..09_*.md` specs, and generated artifacts without mutating anything.
pub fn preview_project_sync(
    current_spec_revision: i64,
    screens: &[ProjectSyncScreenInput],
    pending_changes: &[PendingSyncChange],
) -> Result<ProjectSyncPreviewResult, ProjectSyncError> {
    let mut sync_items = Vec::with_capacity(pending_changes.len());

    for change in pending_changes {
        let mut affected_screens = Vec::new();
        let mut affected_element_count = 0usize;
        let mut skipped_locked_elements = Vec::new();
        let is_root = change.category.is_root_token_category();

        for screen in screens {
            let locked_set: HashSet<&str> =
                screen.locked_ff_ids.iter().map(String::as_str).collect();
            let matched = Rc::new(RefCell::new(0usize));
            let skipped: Rc<RefCell<Vec<SkippedLockedElement>>> = Rc::new(RefCell::new(Vec::new()));

            let role = change.selector_role.clone();
            let sid = screen.screen_id.clone();
            let locked_owned: HashSet<String> =
                locked_set.into_iter().map(str::to_string).collect();

            if is_root && role.trim().is_empty() {
                // Root CSS token update affects the screen stylesheet + checks for local overrides
                let m_clone = Rc::clone(&matched);
                let s_clone = Rc::clone(&skipped);
                rewrite_str(
                    &screen.html,
                    RewriteStrSettings::new().append_element_content_handler(element!(
                        "[data-ff-id]",
                        move |el| {
                            let ff_id = el.get_attribute("data-ff-id").unwrap_or_default();
                            if locked_owned.contains(&ff_id) {
                                s_clone.borrow_mut().push(SkippedLockedElement {
                                    screen_id: sid.clone(),
                                    element_ff_id: ff_id,
                                    reason: LockedSkipReason::LockedRuleReceipt,
                                });
                            } else if el
                                .get_attribute("data-cowok-local-override")
                                .is_some_and(|v| v.eq_ignore_ascii_case("true"))
                            {
                                s_clone.borrow_mut().push(SkippedLockedElement {
                                    screen_id: sid.clone(),
                                    element_ff_id: ff_id,
                                    reason: LockedSkipReason::LocalOverride,
                                });
                            } else {
                                *m_clone.borrow_mut() += 1;
                            }
                            Ok(())
                        }
                    )),
                )
                .map_err(|e| {
                    ProjectSyncError::HtmlRewrite(format!(
                        "preview_project_sync rewrite failed on screen '{}': {e}",
                        screen.screen_id
                    ))
                })?;
                let mut m_val = *matched.borrow();
                if m_val == 0 {
                    // Screen root itself still receives updated :root tokens
                    m_val = 1;
                }
                affected_element_count += m_val;
                affected_screens.push(AffectedScreenSummary {
                    screen_id: screen.screen_id.clone(),
                    screen_title: screen.screen_title.clone(),
                    matched_count: m_val,
                });
                skipped_locked_elements.extend(skipped.borrow().iter().cloned());
            } else {
                let m_clone = Rc::clone(&matched);
                let s_clone = Rc::clone(&skipped);
                rewrite_str(
                    &screen.html,
                    RewriteStrSettings::new().append_element_content_handler(element!(
                        "*",
                        move |el| {
                            if !element_matches_selector_role(el, &role) {
                                return Ok(());
                            }
                            let ff_id = el
                                .get_attribute("data-ff-id")
                                .unwrap_or_else(|| "anonymous".to_string());
                            if locked_owned.contains(&ff_id) {
                                s_clone.borrow_mut().push(SkippedLockedElement {
                                    screen_id: sid.clone(),
                                    element_ff_id: ff_id,
                                    reason: LockedSkipReason::LockedRuleReceipt,
                                });
                            } else if el
                                .get_attribute("data-cowok-local-override")
                                .is_some_and(|v| v.eq_ignore_ascii_case("true"))
                            {
                                s_clone.borrow_mut().push(SkippedLockedElement {
                                    screen_id: sid.clone(),
                                    element_ff_id: ff_id,
                                    reason: LockedSkipReason::LocalOverride,
                                });
                            } else {
                                *m_clone.borrow_mut() += 1;
                            }
                            Ok(())
                        }
                    )),
                )
                .map_err(|e| {
                    ProjectSyncError::HtmlRewrite(format!(
                        "preview_project_sync rewrite failed on screen '{}': {e}",
                        screen.screen_id
                    ))
                })?;
                let m_val = *matched.borrow();
                if m_val > 0 {
                    affected_element_count += m_val;
                    affected_screens.push(AffectedScreenSummary {
                        screen_id: screen.screen_id.clone(),
                        screen_title: screen.screen_title.clone(),
                        matched_count: m_val,
                    });
                }
                skipped_locked_elements.extend(skipped.borrow().iter().cloned());
            }
        }

        sync_items.push(SyncPreviewItem {
            item_id: change.item_id.clone(),
            category: change.category,
            summary_key: change.category.summary_key().to_string(),
            before_value: change.before_value.clone(),
            after_value: change.after_value.clone(),
            wcag_contrast_ratio: infer_wcag_contrast_ratio(change),
            default_checked: true,
            affected_screens,
            affected_element_count,
            skipped_locked_elements,
            target_spec_keys: SpecSyncRouter::target_spec_keys(change.category),
            generated_artifacts: SpecSyncRouter::generated_artifacts(change.category),
        });
    }

    Ok(ProjectSyncPreviewResult {
        current_spec_revision,
        screen_ast_revisions: screens
            .iter()
            .map(|s| (s.screen_id.clone(), s.ast_revision))
            .collect(),
        sync_items,
    })
}

fn reject_unsafe_css_or_script_tokens(raw: &str, field: &str) -> Result<(), ProjectSyncError> {
    let lower = raw.to_ascii_lowercase();
    let compact: String = lower.chars().filter(|c| !c.is_whitespace()).collect();
    for forbidden in [
        "url(",
        "expression(",
        "javascript:",
        "vbscript:",
        "data:",
        "<script",
        "</style",
        "behavior:",
        "-moz-binding",
        "@import",
    ] {
        if lower.contains(forbidden) || compact.contains(forbidden) {
            return Err(ProjectSyncError::UnsafeCss(format!(
                "Blocked unsafe token '{forbidden}' in '{field}'"
            )));
        }
    }
    if raw.contains('\0') || raw.contains('<') || raw.contains('>') {
        return Err(ProjectSyncError::UnsafeCss(format!(
            "Blocked unsafe control/markup character in '{field}'"
        )));
    }
    Ok(())
}

fn validate_safe_attr_token(
    raw: &str,
    field: &str,
    max_len: usize,
) -> Result<String, ProjectSyncError> {
    let trimmed = raw.trim();
    reject_unsafe_css_or_script_tokens(trimmed, field)?;
    if trimmed.is_empty() || trimmed.len() > max_len {
        return Err(ProjectSyncError::UnsafeCss(format!(
            "Invalid length for '{field}'"
        )));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':' | b',' | b' ' | b'.'))
    {
        return Err(ProjectSyncError::UnsafeCss(format!(
            "Disallowed characters in '{field}'"
        )));
    }
    Ok(trimmed.to_string())
}

fn normalize_fx_attr_value(
    raw: &str,
    expected_attr_prefix: &str,
) -> Result<String, ProjectSyncError> {
    let trimmed = raw.trim();
    reject_unsafe_css_or_script_tokens(trimmed, expected_attr_prefix)?;
    let stripped = if let Some(rest) = trimmed.strip_prefix(expected_attr_prefix) {
        rest.trim_start_matches('=')
            .trim_matches(|c| c == '"' || c == '\'')
    } else {
        trimmed
    };
    validate_safe_attr_token(stripped, expected_attr_prefix, 96)
}

fn insert_validated_css_decl(
    vars: &mut BTreeMap<String, String>,
    prop: &str,
    val: &str,
) -> Result<(), ProjectSyncError> {
    reject_unsafe_css_or_script_tokens(val, prop)?;
    let trimmed_prop = prop.trim();
    let trimmed_val = val.trim();
    if trimmed_prop.is_empty() || trimmed_val.is_empty() {
        return Ok(());
    }
    validate_and_scrub_css_tokens(&format!("{trimmed_prop}: {trimmed_val};"), true)
        .map_err(|e| ProjectSyncError::UnsafeCss(e.to_string()))?;
    vars.insert(trimmed_prop.to_ascii_lowercase(), trimmed_val.to_string());
    Ok(())
}

fn json_scalar_to_string(v: &serde_json::Value) -> Option<String> {
    match v {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn extract_safe_css_vars(
    change: &PendingSyncChange,
) -> Result<BTreeMap<String, String>, ProjectSyncError> {
    let mut vars = BTreeMap::new();
    let Some(obj) = change.patch_payload.as_object() else {
        return Ok(vars);
    };

    if let Some(map) = obj.get("cssVars").and_then(|v| v.as_object()) {
        for (k, v) in map {
            if let Some(val_str) = json_scalar_to_string(v) {
                if k.starts_with("--") {
                    insert_validated_css_decl(&mut vars, k, &val_str)?;
                }
            }
        }
    }
    if let (Some(k), Some(v)) = (
        obj.get("cssVar").and_then(|v| v.as_str()),
        obj.get("value").and_then(json_scalar_to_string),
    ) {
        if k.starts_with("--") {
            insert_validated_css_decl(&mut vars, k, &v)?;
        }
    }
    if let Some(styles_map) = obj.get("styles").and_then(|v| v.as_object()) {
        for (k, v) in styles_map {
            if let Some(val_str) = json_scalar_to_string(v) {
                insert_validated_css_decl(&mut vars, k, &val_str)?;
            }
        }
    }

    // Format Toolbar properties mapped cleanly to validated inline CSS declarations
    for (json_key, css_prop) in [
        ("color", "color"),
        ("backgroundColor", "background-color"),
        ("borderColor", "border-color"),
        ("fontSize", "font-size"),
        ("fontWeight", "font-weight"),
        ("borderRadius", "border-radius"),
        ("padding", "padding"),
        ("textAlign", "text-align"),
    ] {
        if let Some(val) = obj.get(json_key).and_then(json_scalar_to_string) {
            insert_validated_css_decl(&mut vars, css_prop, &val)?;
        }
    }

    // Surface style preset mapping (fail-closed against unsafe tokens)
    if let Some(surface_raw) = obj.get("surfaceStyle").and_then(|v| v.as_str()) {
        let surface = validate_safe_attr_token(surface_raw, "surfaceStyle", 48)?;
        match surface.to_ascii_lowercase().as_str() {
            "glass" | "frosted" => {
                insert_validated_css_decl(&mut vars, "backdrop-filter", "blur(12px)")?;
            }
            "elevated" | "raised" => {
                insert_validated_css_decl(&mut vars, "box-shadow", "0 8px 24px rgb(15, 23, 42)")?;
            }
            "flat" | "plain" => {
                insert_validated_css_decl(&mut vars, "box-shadow", "none")?;
            }
            "outlined" | "bordered" => {
                insert_validated_css_decl(&mut vars, "border-color", "currentColor")?;
            }
            _ => {}
        }
    }

    // Icon patch CSS properties (color, size, strokeWidth)
    if let Some(icon_val) = obj.get("iconPatch") {
        match icon_val {
            serde_json::Value::String(s) => {
                let _ = validate_safe_attr_token(s, "iconPatch", 64)?;
            }
            serde_json::Value::Object(icon_obj) => {
                if let Some(c) = icon_obj.get("color").and_then(|v| v.as_str()) {
                    insert_validated_css_decl(&mut vars, "color", c)?;
                }
                if let Some(sz) = icon_obj.get("size").and_then(json_scalar_to_string) {
                    let norm = if sz.chars().all(|c| c.is_ascii_digit() || c == '.') {
                        format!("{sz}px")
                    } else {
                        sz
                    };
                    insert_validated_css_decl(&mut vars, "--cowok-icon-size", &norm)?;
                }
                if let Some(sw) = icon_obj.get("strokeWidth").and_then(json_scalar_to_string) {
                    let norm = if sw.chars().all(|c| c.is_ascii_digit() || c == '.') {
                        format!("{sw}px")
                    } else {
                        sw
                    };
                    insert_validated_css_decl(&mut vars, "--cowok-icon-stroke", &norm)?;
                }
            }
            _ => {}
        }
    }

    // Composable FX stack (`fxStack`) CSS variables
    if let Some(fx_items) = obj.get("fxStack").and_then(|v| v.as_array()) {
        for item in fx_items {
            if let Some(item_obj) = item.as_object() {
                if let Some(fx_vars) = item_obj.get("cssVars").and_then(|v| v.as_object()) {
                    for (k, v) in fx_vars {
                        if let Some(val_str) = json_scalar_to_string(v) {
                            insert_validated_css_decl(&mut vars, k, &val_str)?;
                        }
                    }
                }
            }
        }
    }

    Ok(vars)
}

fn extract_safe_data_attrs(
    change: &PendingSyncChange,
) -> Result<BTreeMap<String, String>, ProjectSyncError> {
    let mut attrs = BTreeMap::new();
    let Some(obj) = change.patch_payload.as_object() else {
        return Ok(attrs);
    };

    if let Some(map) = obj.get("dataAttrs").and_then(|v| v.as_object()) {
        for (k, v) in map {
            if let Some(val) = v.as_str() {
                reject_unsafe_css_or_script_tokens(val, k)?;
                if k.starts_with("data-cowok-")
                    && k.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                    && val.len() <= 128
                {
                    attrs.insert(k.clone(), val.trim().to_string());
                }
            }
        }
    }

    if let Some(surface_raw) = obj.get("surfaceStyle").and_then(|v| v.as_str()) {
        let surface = validate_safe_attr_token(surface_raw, "surfaceStyle", 48)?;
        attrs.insert("data-cowok-surface".to_string(), surface);
    }

    if let Some(icon_val) = obj.get("iconPatch") {
        match icon_val {
            serde_json::Value::String(s) => {
                let safe_icon = validate_safe_attr_token(s, "iconPatch", 64)?;
                attrs.insert("data-cowok-icon".to_string(), safe_icon);
            }
            serde_json::Value::Object(icon_obj) => {
                for key in ["iconName", "name", "slug", "iconId"] {
                    if let Some(s) = icon_obj.get(key).and_then(|v| v.as_str()) {
                        let safe_icon = validate_safe_attr_token(s, "iconPatch", 64)?;
                        attrs.insert("data-cowok-icon".to_string(), safe_icon);
                        break;
                    }
                }
            }
            _ => {}
        }
    }

    if let Some(fx_items) = obj.get("fxStack").and_then(|v| v.as_array()) {
        let mut fx_ids = Vec::new();
        for item in fx_items {
            let Some(item_obj) = item.as_object() else {
                continue;
            };
            if let Some(fx_id) = item_obj.get("fxId").and_then(|v| v.as_str()) {
                let safe_id = validate_safe_attr_token(fx_id, "fxStack.fxId", 64)?;
                fx_ids.push(safe_id);
            }
            if let Some(m) = item_obj.get("motionAttr").and_then(|v| v.as_str()) {
                if !m.trim().is_empty() {
                    let safe_m = normalize_fx_attr_value(m, "data-cowok-motion")?;
                    attrs.insert("data-cowok-motion".to_string(), safe_m);
                }
            }
            if let Some(m) = item_obj.get("microAttr").and_then(|v| v.as_str()) {
                if !m.trim().is_empty() {
                    let safe_m = normalize_fx_attr_value(m, "data-cowok-micro")?;
                    attrs.insert("data-cowok-micro".to_string(), safe_m);
                }
            }
            if let Some(m) = item_obj.get("iconAnimAttr").and_then(|v| v.as_str()) {
                if !m.trim().is_empty() {
                    let safe_m = normalize_fx_attr_value(m, "data-cowok-icon-anim")?;
                    attrs.insert("data-cowok-icon-anim".to_string(), safe_m);
                }
            }
        }
        if !fx_ids.is_empty() {
            attrs.insert("data-cowok-fx-stack".to_string(), fx_ids.join(","));
        }
    }

    Ok(attrs)
}

fn project_root_css_var_name(prop: &str) -> Option<String> {
    if prop.starts_with("--") {
        return Some(prop.to_string());
    }
    match prop {
        "color" => Some("--cowok-color".to_string()),
        "background-color" => Some("--cowok-bg".to_string()),
        "border-color" => Some("--cowok-border-color".to_string()),
        "font-size" => Some("--cowok-font-size".to_string()),
        "font-weight" => Some("--cowok-font-weight".to_string()),
        "border-radius" => Some("--cowok-radius".to_string()),
        "padding" => Some("--cowok-padding".to_string()),
        _ => None,
    }
}

fn collect_root_before_vars(
    change: &PendingSyncChange,
    added_root_keys: &[String],
    root_before_vars: &mut BTreeMap<String, String>,
) {
    if let Some(obj) = change.patch_payload.as_object() {
        if let Some(before_map) = obj.get("beforeCssVars").and_then(|v| v.as_object()) {
            for (k, v) in before_map {
                if let Some(val_str) = json_scalar_to_string(v) {
                    if k.starts_with("--")
                        && validate_and_scrub_css_tokens(&format!("{k}: {val_str};"), true).is_ok()
                    {
                        root_before_vars.insert(k.clone(), val_str.trim().to_string());
                    }
                }
            }
        }
    }
    if added_root_keys.len() == 1 {
        let key = &added_root_keys[0];
        let before = change.before_value.trim();
        if !before.is_empty()
            && !root_before_vars.contains_key(key)
            && validate_and_scrub_css_tokens(&format!("{key}: {before};"), true).is_ok()
        {
            root_before_vars.insert(key.clone(), before.to_string());
        }
    }
}

fn scan_locked_and_override_ff_ids(html: &str, locked_set: &HashSet<String>) -> BTreeSet<String> {
    let found = Rc::new(RefCell::new(BTreeSet::new()));
    let found_clone = Rc::clone(&found);
    let locked_owned = locked_set.clone();
    let _ = rewrite_str(
        html,
        RewriteStrSettings::new().append_element_content_handler(element!(
            "[data-ff-id]",
            move |el| {
                let ff_id = el.get_attribute("data-ff-id").unwrap_or_default();
                if ff_id.is_empty() {
                    return Ok(());
                }
                if locked_owned.contains(&ff_id)
                    || el
                        .get_attribute("data-cowok-local-override")
                        .is_some_and(|v| v.eq_ignore_ascii_case("true"))
                {
                    found_clone.borrow_mut().insert(ff_id);
                }
                Ok(())
            }
        )),
    );
    let result = found.borrow().clone();
    result
}

fn build_screen_root_style_block(
    root_css_vars: &BTreeMap<String, String>,
    root_before_vars: &BTreeMap<String, String>,
    shielded_ff_ids: &BTreeSet<String>,
) -> Option<String> {
    if root_css_vars.is_empty() {
        return None;
    }
    let root_body: String = root_css_vars
        .iter()
        .map(|(k, v)| format!("{k}:{v};"))
        .collect();
    let mut shield_rules = String::new();
    for ff_id in shielded_ff_ids {
        if !is_valid_ff_id(ff_id) {
            continue;
        }
        let decls: String = root_css_vars
            .keys()
            .map(|k| {
                let preserved = root_before_vars
                    .get(k)
                    .map(String::as_str)
                    .unwrap_or("inherit");
                format!("{k}:{preserved};")
            })
            .collect();
        if !decls.is_empty() {
            shield_rules.push_str(&format!("[data-ff-id=\"{ff_id}\"]{{{decls}}}"));
        }
    }
    Some(format!(
        "<style data-cowok-sync-tokens=\"true\">:root{{{root_body}}}{shield_rules}</style>"
    ))
}

fn merge_inline_style_vars(
    existing_style: Option<String>,
    vars: &BTreeMap<String, String>,
) -> String {
    let mut decls: BTreeMap<String, String> = BTreeMap::new();
    if let Some(raw) = existing_style {
        for part in raw.split(';') {
            if let Some((k, v)) = part.split_once(':') {
                let kt = k.trim();
                let vt = v.trim();
                if !kt.is_empty() && !vt.is_empty() {
                    decls.insert(kt.to_string(), vt.to_string());
                }
            }
        }
    }
    for (k, v) in vars {
        decls.insert(k.clone(), v.clone());
    }
    decls
        .into_iter()
        .map(|(k, v)| format!("{k}:{v}"))
        .collect::<Vec<_>>()
        .join(";")
}

/// Step B Atomic Selective Split Execution:
/// - Acquires per-project lock & checks OCC (`expected_spec_revision` + `screen_ast_revisions`)
/// - Refactors checked `[✓]` items across all screens via `lol_html`, strictly skipping locked
///   and `data-cowok-local-override="true"` elements and preserving 100% of unique text/links/data
/// - Tags unchecked `[ ]` items strictly on `source_ff_id` of `source_screen_id`
/// - Generates Multi-Spec SSOT markdown sections (`02..09_*.md`) and calls `SpecCompilerHook`.
pub fn execute_project_sync(
    input: &ExecuteProjectSyncInput,
    screens: &[ProjectSyncScreenInput],
    compiler_hook: &dyn SpecCompilerHook,
) -> Result<ProjectSyncExecutionResult, ProjectSyncError> {
    let mutex = project_sync_mutex(&input.project_id);
    let _guard = mutex.lock().unwrap_or_else(|p| p.into_inner());
    execute_project_sync_unlocked(input, screens, compiler_hook)
}

/// Executes project-wide sync refactoring assuming the caller already holds `project_sync_mutex(&input.project_id)`.
pub fn execute_project_sync_unlocked(
    input: &ExecuteProjectSyncInput,
    screens: &[ProjectSyncScreenInput],
    compiler_hook: &dyn SpecCompilerHook,
) -> Result<ProjectSyncExecutionResult, ProjectSyncError> {
    // 1. Strict OCC verification — abort with 409 SPEC_REVISION_CONFLICT and ZERO partial mutations
    if input.expected_spec_revision != input.current_spec_revision {
        return Err(ProjectSyncError::SpecRevisionConflict {
            reason: format!(
                "Spec revision mismatch: expected {}, actual {}",
                input.expected_spec_revision, input.current_spec_revision
            ),
            expected_revision: input.expected_spec_revision,
            actual_revision: input.current_spec_revision,
        });
    }
    for screen in screens {
        if let Some(&expected_ast) = input.screen_ast_revisions.get(&screen.screen_id) {
            if expected_ast != screen.ast_revision {
                return Err(ProjectSyncError::SpecRevisionConflict {
                    reason: format!(
                        "Screen '{}' AST revision mismatch: expected {}, actual {}",
                        screen.screen_id, expected_ast, screen.ast_revision
                    ),
                    expected_revision: expected_ast,
                    actual_revision: screen.ast_revision,
                });
            }
        }
    }

    let decision_map: HashMap<&str, &SyncItemDecision> = input
        .item_decisions
        .iter()
        .map(|d| (d.item_id.as_str(), d))
        .collect();
    let checked_set: HashSet<&str> = input.checked_item_ids.iter().map(String::as_str).collect();
    let unchecked_set: HashSet<&str> = input
        .unchecked_local_item_ids
        .iter()
        .map(String::as_str)
        .collect();

    let mut checked_changes: Vec<&PendingSyncChange> = Vec::new();
    let mut reference_changes: Vec<(&PendingSyncChange, Vec<String>)> = Vec::new();
    let mut unchecked_changes: Vec<&PendingSyncChange> = Vec::new();

    for ch in &input.pending_changes {
        if let Some(dec) = decision_map.get(ch.item_id.as_str()) {
            match dec.tier {
                SyncDecisionTier::Promoted => checked_changes.push(ch),
                SyncDecisionTier::Reference => {
                    let applies = if dec.applies_to.is_empty() {
                        default_applies_to_all()
                    } else {
                        dec.applies_to.clone()
                    };
                    reference_changes.push((ch, applies));
                }
                SyncDecisionTier::Local => unchecked_changes.push(ch),
            }
        } else if checked_set.contains(ch.item_id.as_str()) {
            checked_changes.push(ch);
        } else if unchecked_set.contains(ch.item_id.as_str()) {
            unchecked_changes.push(ch);
        }
    }

    // Pre-validate all CSS tokens & data attributes fail-closed before touching any screen
    type RolePatchEntry = (String, BTreeMap<String, String>, BTreeMap<String, String>);
    let mut root_css_vars: BTreeMap<String, String> = BTreeMap::new();
    let mut root_before_vars: BTreeMap<String, String> = BTreeMap::new();
    let mut role_patches: Vec<RolePatchEntry> = Vec::new();
    for ch in &checked_changes {
        let vars = extract_safe_css_vars(ch)?;
        let attrs = extract_safe_data_attrs(ch)?;
        if ch.category.is_root_token_category() && ch.selector_role.trim().is_empty() {
            let mut added_keys = Vec::new();
            for (k, v) in vars {
                if let Some(root_var) = project_root_css_var_name(&k) {
                    if validate_and_scrub_css_tokens(&format!("{root_var}: {v};"), true).is_ok() {
                        root_css_vars.insert(root_var.clone(), v);
                        added_keys.push(root_var);
                    }
                }
            }
            collect_root_before_vars(ch, &added_keys, &mut root_before_vars);
        } else {
            role_patches.push((ch.selector_role.clone(), vars, attrs));
        }
    }

    let mut local_vars: BTreeMap<String, String> = BTreeMap::new();
    let mut local_attrs: BTreeMap<String, String> = BTreeMap::new();
    for ch in &unchecked_changes {
        for (k, v) in extract_safe_css_vars(ch)? {
            local_vars.insert(k, v);
        }
        for (k, v) in extract_safe_data_attrs(ch)? {
            local_attrs.insert(k, v);
        }
    }

    let mut refactored_screens = Vec::new();
    let mut refactored_elements_count = 0usize;
    let mut skipped_locked_count = 0usize;

    for screen in screens {
        let base_sha256 = compute_sha256_hex(screen.html.as_bytes());
        let locked_set: HashSet<String> = screen.locked_ff_ids.iter().cloned().collect();
        let is_source_screen = screen.screen_id == input.source_screen_id;
        let source_ff_id = input.source_ff_id.clone();

        // Pre-scan locked / local-override [data-ff-id] elements when :root tokens change so
        // skipped_locked_count matches preview_project_sync and locked elements receive CSS var shielding.
        let shielded_ff_ids = if !root_css_vars.is_empty() {
            scan_locked_and_override_ff_ids(&screen.html, &locked_set)
        } else {
            BTreeSet::new()
        };
        let screen_root_style_block =
            build_screen_root_style_block(&root_css_vars, &root_before_vars, &shielded_ff_ids);

        let modified = Rc::new(RefCell::new(0usize));
        let skipped_ids: Rc<RefCell<BTreeSet<String>>> =
            Rc::new(RefCell::new(shielded_ff_ids.clone()));
        let root_block_injected = Rc::new(RefCell::new(false));

        let m_el = Rc::clone(&modified);
        let s_ids = Rc::clone(&skipped_ids);
        let role_patches_clone = role_patches.clone();
        let local_vars_clone = local_vars.clone();
        let local_attrs_clone = local_attrs.clone();
        let has_unchecked = !unchecked_changes.is_empty();

        let m_head = Rc::clone(&modified);
        let root_inj_flag = Rc::clone(&root_block_injected);
        let root_block_for_head = screen_root_style_block.clone();

        let mut settings = RewriteStrSettings::new();
        if let Some(block) = root_block_for_head {
            let block_replace = block.clone();
            let flag_rep = Rc::clone(&root_inj_flag);
            let m_rep = Rc::clone(&m_head);
            settings = settings
                .append_element_content_handler(element!(
                    "style[data-cowok-sync-tokens]",
                    move |el| {
                        el.replace(&block_replace, ContentType::Html);
                        *flag_rep.borrow_mut() = true;
                        *m_rep.borrow_mut() += 1;
                        Ok(())
                    }
                ))
                .append_element_content_handler(element!("head", move |el| {
                    if !*root_inj_flag.borrow() {
                        el.append(&block, ContentType::Html);
                        *root_inj_flag.borrow_mut() = true;
                        *m_head.borrow_mut() += 1;
                    }
                    Ok(())
                }));
        }

        settings = settings.append_element_content_handler(element!("*", move |el| {
            let ff_id = el.get_attribute("data-ff-id").unwrap_or_default();
            let is_source_target = is_source_screen && !ff_id.is_empty() && ff_id == source_ff_id;
            let was_local_override = el
                .get_attribute("data-cowok-local-override")
                .is_some_and(|v| v.eq_ignore_ascii_case("true"));
            let is_locked = !ff_id.is_empty() && locked_set.contains(&ff_id);

            // 1. Checked project-wide role/archetype/shell element refactor.
            //    When `is_source_target && has_unchecked`, checked rules STILL apply to `source_ff_id`
            //    for properties/attrs NOT overridden by `unchecked_local_item_ids`!
            for (role, vars, attrs) in &role_patches_clone {
                if !element_matches_selector_role(el, role) {
                    continue;
                }
                // Locked Element Shield: strictly skip locked receipts and non-source local overrides
                if is_locked || (was_local_override && !(is_source_target && has_unchecked)) {
                    let key = if ff_id.is_empty() {
                        "anonymous".to_string()
                    } else {
                        ff_id.clone()
                    };
                    s_ids.borrow_mut().insert(key);
                    continue;
                }
                let mut touched = false;
                if !vars.is_empty() {
                    let filtered_vars: BTreeMap<String, String> =
                        if is_source_target && has_unchecked {
                            vars.iter()
                                .filter(|(k, _)| !local_vars_clone.contains_key(*k))
                                .map(|(k, v)| (k.clone(), v.clone()))
                                .collect()
                        } else {
                            vars.clone()
                        };
                    if !filtered_vars.is_empty() {
                        let merged =
                            merge_inline_style_vars(el.get_attribute("style"), &filtered_vars);
                        el.set_attribute("style", &merged)?;
                        touched = true;
                    }
                }
                for (k, v) in attrs {
                    if is_source_target && has_unchecked && local_attrs_clone.contains_key(k) {
                        continue;
                    }
                    el.set_attribute(k, v)?;
                    touched = true;
                }
                if touched {
                    *m_el.borrow_mut() += 1;
                }
            }

            // 2. Local-only unchecked items apply strictly to source_ff_id on source_screen_id
            //    AFTER checked role patches so unchecked local overrides win on colliding properties.
            if is_source_target && has_unchecked {
                el.set_attribute("data-cowok-local-override", "true")?;
                if !local_vars_clone.is_empty() {
                    let merged =
                        merge_inline_style_vars(el.get_attribute("style"), &local_vars_clone);
                    el.set_attribute("style", &merged)?;
                }
                for (k, v) in &local_attrs_clone {
                    el.set_attribute(k, v)?;
                }
                *m_el.borrow_mut() += 1;
            }
            Ok(())
        }));

        let mut next_html = rewrite_str(&screen.html, settings)
            .map_err(|e| ProjectSyncError::HtmlRewrite(e.to_string()))?;

        // Fallback if fragment had no <head> tag for root tokens
        if let Some(ref block) = screen_root_style_block {
            if !*root_block_injected.borrow() {
                next_html = format!("{block}\n{next_html}");
                *modified.borrow_mut() += 1;
            }
        }

        let mod_count = *modified.borrow();
        let skip_count = skipped_ids.borrow().len();
        let result_sha256 = compute_sha256_hex(next_html.as_bytes());
        skipped_locked_count += skip_count;

        if mod_count > 0 || result_sha256 != base_sha256 {
            refactored_elements_count += mod_count;
            refactored_screens.push(RefactoredScreenOutput {
                screen_id: screen.screen_id.clone(),
                previous_ast_revision: screen.ast_revision,
                next_ast_revision: screen.ast_revision + 1,
                base_sha256,
                result_sha256,
                html: next_html,
                modified_elements: mod_count,
                skipped_locked_elements: skip_count,
            });
        }
    }

    // Build Multi-Spec SSOT updates across 02..09_*.md & PATTERN_LIBRARY.md (Story 17.9 3-Tier)
    let mut spec_key_set: BTreeSet<String> = BTreeSet::new();
    let mut spec_markdown_sections: BTreeMap<String, String> = BTreeMap::new();
    let mut pattern_library_updates: Vec<PatternLibrarySyncUpdate> = Vec::new();

    for ch in &checked_changes {
        let applies = decision_map
            .get(ch.item_id.as_str())
            .map(|d| d.applies_to.clone())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(default_applies_to_all);
        let slug = format!(
            "sync-{}-{}",
            ch.category.as_str().replace('_', "-"),
            ch.item_id.to_ascii_lowercase().replace('_', "-")
        );
        let summary = format!(
            "`{}` (`{}`): `{}` -> `{}` (appliesTo: `{}`)",
            ch.category.as_str(),
            if ch.selector_role.is_empty() {
                ":root"
            } else {
                ch.selector_role.as_str()
            },
            ch.before_value,
            ch.after_value,
            applies.join(", ")
        );
        pattern_library_updates.push(PatternLibrarySyncUpdate {
            item_id: ch.item_id.clone(),
            pattern_slug: slug,
            enforcement: "promoted".to_string(),
            applies_to: applies,
            summary: summary.clone(),
        });
        for key in SpecSyncRouter::target_spec_keys(ch.category) {
            spec_key_set.insert(key.clone());
            let entry = spec_markdown_sections.entry(key).or_default();
            entry.push_str(&format!("- [CONFIRMED] {summary}\n"));
        }
    }

    for (ch, applies) in &reference_changes {
        spec_key_set.insert("PATTERN_LIBRARY".to_string());
        let slug = format!(
            "ref-{}-{}",
            ch.category.as_str().replace('_', "-"),
            ch.item_id.to_ascii_lowercase().replace('_', "-")
        );
        let summary = format!(
            "`{}` (`{}`): `{}` -> `{}` (appliesTo: `{}`)",
            ch.category.as_str(),
            if ch.selector_role.is_empty() {
                ":root"
            } else {
                ch.selector_role.as_str()
            },
            ch.before_value,
            ch.after_value,
            applies.join(", ")
        );
        pattern_library_updates.push(PatternLibrarySyncUpdate {
            item_id: ch.item_id.clone(),
            pattern_slug: slug.clone(),
            enforcement: "reference".to_string(),
            applies_to: applies.clone(),
            summary: summary.clone(),
        });
        let entry = spec_markdown_sections
            .entry("PATTERN_LIBRARY".to_string())
            .or_default();
        entry.push_str(&format!(
            "- [COLLECTED] **{}** (`{}`) — appliesTo: `{}` | {summary}\n",
            ch.category.as_str(),
            slug,
            applies.join(", ")
        ));
    }

    if !unchecked_changes.is_empty() {
        spec_key_set.insert("09_QA_ACCEPTANCE".to_string());
        let entry = spec_markdown_sections
            .entry("09_QA_ACCEPTANCE".to_string())
            .or_default();
        entry.push_str("\n## Approved User Design Exceptions\n");
        let note = input
            .local_waiver_note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Local visual override preserved by user during selective sync");
        for ch in &unchecked_changes {
            entry.push_str(&format!(
                "- [LOCAL_OVERRIDE] screen=`{}` element=`{}` category=`{}` (`{}` -> `{}`): {}\n",
                input.source_screen_id,
                input.source_ff_id,
                ch.category.as_str(),
                ch.before_value,
                ch.after_value,
                note
            ));
        }
    }

    let updated_spec_keys: Vec<String> = spec_key_set.into_iter().collect();
    let compiler_hook_notes = compiler_hook
        .on_specs_synced(&input.project_id, &updated_spec_keys)
        .map_err(ProjectSyncError::CompilerHook)?;

    Ok(ProjectSyncExecutionResult {
        refactored_screens_count: refactored_screens.len(),
        refactored_screens,
        updated_spec_keys,
        spec_markdown_sections,
        refactored_elements_count,
        skipped_locked_count,
        local_only_count: unchecked_changes.len(),
        reference_only_count: reference_changes.len(),
        pattern_library_updates,
        compiler_hook_notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_screens() -> Vec<ProjectSyncScreenInput> {
        vec![
            ProjectSyncScreenInput {
                screen_id: "scr-home".to_string(),
                screen_title: "Home".to_string(),
                ast_revision: 3,
                html: r#"<!DOCTYPE html><html><head><title>Home</title></head><body>
                    <button data-ff-id="btn-1" data-cowok-role="primary-cta">Start Free Trial</button>
                    <button data-ff-id="btn-locked" data-cowok-role="primary-cta">Locked CTA</button>
                </body></html>"#
                    .to_string(),
                locked_ff_ids: vec!["btn-locked".to_string()],
            },
            ProjectSyncScreenInput {
                screen_id: "scr-pricing".to_string(),
                screen_title: "Pricing".to_string(),
                ast_revision: 5,
                html: r#"<!DOCTYPE html><html><head><title>Pricing</title></head><body>
                    <button data-ff-id="btn-2" data-cowok-role="primary-cta">Upgrade $49/mo</button>
                    <button data-ff-id="btn-override" data-cowok-role="primary-cta" data-cowok-local-override="true">Custom Local CTA</button>
                </body></html>"#
                    .to_string(),
                locked_ff_ids: Vec::new(),
            },
        ]
    }

    #[test]
    fn preview_and_execute_sync_refactor_multi_screen_respecting_locked_element_shield_and_copy() {
        let screens = sample_screens();
        let changes = vec![
            PendingSyncChange {
                item_id: "chg-color".to_string(),
                category: SyncChangeCategory::ColorTokens,
                selector_role: String::new(),
                before_value: "#0057FF".to_string(),
                after_value: "#0F766E".to_string(),
                patch_payload: serde_json::json!({
                    "cssVars": { "--action-primary": "#0F766E" },
                    "bgHex": "#0F766E",
                    "textHex": "#FFFFFF"
                }),
            },
            PendingSyncChange {
                item_id: "chg-fx".to_string(),
                category: SyncChangeCategory::MotionOrMicroFx,
                selector_role: "primary-cta".to_string(),
                before_value: "none".to_string(),
                after_value: "tactile-press".to_string(),
                patch_payload: serde_json::json!({
                    "dataAttrs": { "data-cowok-micro": "tactile-press" }
                }),
            },
        ];

        let preview = preview_project_sync(7, &screens, &changes).expect("preview");
        assert_eq!(preview.current_spec_revision, 7);
        assert_eq!(preview.sync_items.len(), 2);
        assert!(preview.sync_items[0].wcag_contrast_ratio.unwrap() >= 4.5);
        assert_eq!(preview.sync_items[1].affected_element_count, 2);
        assert_eq!(preview.sync_items[1].skipped_locked_elements.len(), 2);

        let mut rev_map = BTreeMap::new();
        rev_map.insert("scr-home".to_string(), 3);
        rev_map.insert("scr-pricing".to_string(), 5);

        let exec = execute_project_sync(
            &ExecuteProjectSyncInput {
                project_id: "proj-1".to_string(),
                source_screen_id: "scr-home".to_string(),
                source_ff_id: "btn-1".to_string(),
                current_spec_revision: 7,
                expected_spec_revision: 7,
                screen_ast_revisions: rev_map,
                pending_changes: changes,
                checked_item_ids: vec!["chg-color".to_string(), "chg-fx".to_string()],
                unchecked_local_item_ids: Vec::new(),
                item_decisions: Vec::new(),
                local_waiver_note: None,
            },
            &screens,
            &NoopSpecCompilerHook,
        )
        .expect("execute sync");

        assert_eq!(exec.refactored_screens_count, 2);
        assert_eq!(exec.skipped_locked_count, 2);
        assert!(exec
            .updated_spec_keys
            .contains(&"04_DESIGN_TOKENS".to_string()));
        assert!(exec
            .updated_spec_keys
            .contains(&"08_INTERACTION_STATES".to_string()));

        let home = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-home")
            .unwrap();
        assert!(home.html.contains("--action-primary:#0F766E"));
        assert!(home.html.contains("Start Free Trial"));
        assert!(home.html.contains("Locked CTA"));
        assert!(
            !home.html.contains(
                "data-ff-id=\"btn-locked\" data-cowok-role=\"primary-cta\" data-cowok-micro"
            ),
            "Locked button must never receive synced micro-fx"
        );

        let pricing = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-pricing")
            .unwrap();
        assert!(pricing.html.contains("Upgrade $49/mo"));
        assert!(pricing.html.contains("Custom Local CTA"));
        assert!(
            !pricing
                .html
                .contains("data-cowok-local-override=\"true\" data-cowok-micro"),
            "Local override button must never be overwritten"
        );
    }

    #[test]
    fn execute_sync_aborts_with_409_spec_revision_conflict_on_stale_revision() {
        let screens = sample_screens();
        let err = execute_project_sync(
            &ExecuteProjectSyncInput {
                project_id: "proj-1".to_string(),
                source_screen_id: "scr-home".to_string(),
                source_ff_id: "btn-1".to_string(),
                current_spec_revision: 9,
                expected_spec_revision: 7,
                screen_ast_revisions: BTreeMap::new(),
                pending_changes: Vec::new(),
                checked_item_ids: Vec::new(),
                unchecked_local_item_ids: Vec::new(),
                item_decisions: Vec::new(),
                local_waiver_note: None,
            },
            &screens,
            &NoopSpecCompilerHook,
        )
        .unwrap_err();
        assert_eq!(err.code(), "SPEC_REVISION_CONFLICT");
    }

    #[test]
    fn execute_sync_coexists_checked_and_unchecked_on_source_and_maps_format_toolbar_fx_props() {
        let screens = sample_screens();
        let changes = vec![
            PendingSyncChange {
                item_id: "chg-checked".to_string(),
                category: SyncChangeCategory::RadiusAndSurface,
                selector_role: "primary-cta".to_string(),
                before_value: "8px".to_string(),
                after_value: "12px".to_string(),
                patch_payload: serde_json::json!({
                    "borderRadius": "12px",
                    "fontWeight": 700,
                    "backgroundColor": "#111827",
                    "surfaceStyle": "elevated",
                    "iconPatch": { "iconName": "spark", "strokeWidth": "1.85px" },
                    "fxStack": [
                        {
                            "channel": "hover",
                            "fxId": "magnetic",
                            "cssVars": { "--cowok-mag": "6px" },
                            "microAttr": "tactile-press"
                        }
                    ]
                }),
            },
            PendingSyncChange {
                item_id: "chg-unchecked-local".to_string(),
                category: SyncChangeCategory::ColorTokens,
                selector_role: "primary-cta".to_string(),
                before_value: "#111827".to_string(),
                after_value: "#FF0055".to_string(),
                patch_payload: serde_json::json!({
                    "backgroundColor": "#FF0055",
                    "padding": "14px"
                }),
            },
        ];

        let exec = execute_project_sync(
            &ExecuteProjectSyncInput {
                project_id: "proj-coexist".to_string(),
                source_screen_id: "scr-home".to_string(),
                source_ff_id: "btn-1".to_string(),
                current_spec_revision: 1,
                expected_spec_revision: 1,
                screen_ast_revisions: BTreeMap::new(),
                pending_changes: changes,
                checked_item_ids: vec!["chg-checked".to_string()],
                unchecked_local_item_ids: vec!["chg-unchecked-local".to_string()],
                item_decisions: Vec::new(),
                local_waiver_note: Some("Hero CTA keeps custom magenta".to_string()),
            },
            &screens,
            &NoopSpecCompilerHook,
        )
        .expect("coexisting checked+unchecked sync succeeds");

        let home = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-home")
            .unwrap();
        // Source element btn-1 gets BOTH checked properties AND unchecked local override (which wins on background-color)
        assert!(
            home.html.contains("border-radius:12px"),
            "home={}",
            home.html
        );
        assert!(home.html.contains("font-weight:700"), "home={}", home.html);
        assert!(
            home.html.contains("data-cowok-surface=\"elevated\""),
            "home={}",
            home.html
        );
        assert!(
            home.html.contains("data-cowok-icon=\"spark\""),
            "home={}",
            home.html
        );
        assert!(
            home.html.contains("data-cowok-micro=\"tactile-press\""),
            "home={}",
            home.html
        );
        assert!(
            home.html.contains("data-cowok-fx-stack=\"magnetic\""),
            "home={}",
            home.html
        );
        assert!(
            home.html.contains("background-color:#FF0055"),
            "home={}",
            home.html
        );
        assert!(home.html.contains("padding:14px"), "home={}", home.html);
        assert!(
            home.html.contains("data-cowok-local-override=\"true\""),
            "home={}",
            home.html
        );

        // Other screen gets checked properties ONLY (not local #FF0055)
        let pricing = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-pricing")
            .unwrap();
        assert!(
            pricing.html.contains("border-radius:12px"),
            "pricing={}",
            pricing.html
        );
        assert!(
            pricing.html.contains("background-color:#111827"),
            "pricing={}",
            pricing.html
        );
        assert!(
            !pricing.html.contains("#FF0055"),
            "local override must not leak to other screens"
        );

        // Unsafe CSS tokens in Format Toolbar / FX props must fail closed
        let unsafe_change = vec![PendingSyncChange {
            item_id: "chg-evil".to_string(),
            category: SyncChangeCategory::ColorTokens,
            selector_role: "primary-cta".to_string(),
            before_value: "#000".to_string(),
            after_value: "url(javascript:alert(1))".to_string(),
            patch_payload: serde_json::json!({
                "backgroundColor": "url(javascript:alert(1))"
            }),
        }];
        let err = execute_project_sync(
            &ExecuteProjectSyncInput {
                project_id: "proj-evil".to_string(),
                source_screen_id: "scr-home".to_string(),
                source_ff_id: "btn-1".to_string(),
                current_spec_revision: 1,
                expected_spec_revision: 1,
                screen_ast_revisions: BTreeMap::new(),
                pending_changes: unsafe_change,
                checked_item_ids: vec!["chg-evil".to_string()],
                unchecked_local_item_ids: Vec::new(),
                item_decisions: Vec::new(),
                local_waiver_note: None,
            },
            &screens,
            &NoopSpecCompilerHook,
        )
        .unwrap_err();
        assert_eq!(err.code(), "CSS_SECURITY_BLOCKED");
    }

    #[test]
    fn execute_sync_root_only_aligns_skipped_locked_count_and_shields_locked_ff_ids() {
        let screens = sample_screens();
        let changes = vec![PendingSyncChange {
            item_id: "chg-root-color".to_string(),
            category: SyncChangeCategory::ColorTokens,
            selector_role: String::new(),
            before_value: "#0057FF".to_string(),
            after_value: "#0F766E".to_string(),
            patch_payload: serde_json::json!({
                "cssVars": { "--action-primary": "#0F766E" }
            }),
        }];
        let preview = preview_project_sync(2, &screens, &changes).expect("preview");
        let exec = execute_project_sync(
            &ExecuteProjectSyncInput {
                project_id: "proj-root-shield".to_string(),
                source_screen_id: "scr-home".to_string(),
                source_ff_id: "btn-1".to_string(),
                current_spec_revision: 2,
                expected_spec_revision: 2,
                screen_ast_revisions: BTreeMap::new(),
                pending_changes: changes,
                checked_item_ids: vec!["chg-root-color".to_string()],
                unchecked_local_item_ids: Vec::new(),
                item_decisions: Vec::new(),
                local_waiver_note: None,
            },
            &screens,
            &NoopSpecCompilerHook,
        )
        .expect("root-only sync succeeds");

        assert_eq!(
            exec.skipped_locked_count,
            preview.sync_items[0].skipped_locked_elements.len(),
            "root-only skipped_locked_count must match preview"
        );
        let home = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-home")
            .unwrap();
        assert!(
            home.html
                .contains("[data-ff-id=\"btn-locked\"]{--action-primary:#0057FF;}"),
            "locked element must be shielded from :root token override: {}",
            home.html
        );
        let pricing = exec
            .refactored_screens
            .iter()
            .find(|s| s.screen_id == "scr-pricing")
            .unwrap();
        assert!(
            pricing
                .html
                .contains("[data-ff-id=\"btn-override\"]{--action-primary:#0057FF;}"),
            "local-override element must be shielded from :root token override: {}",
            pricing.html
        );
    }
}
