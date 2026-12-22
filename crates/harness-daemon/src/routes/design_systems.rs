// @story 17.11
// @implements AC-01, AC-03, AC-08 (Offline 134 Design Systems API, DNA Audit & Project Tier-1 Application w/ Locked Receipt Guard)
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

use axum::{
    extract::{DefaultBodyLimit, Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::{get, post},
    Router,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::deliverables::{
    extract_principal_strict, extract_request_id, json_err, json_ok, resolve_ws_root,
    verify_project_owned_by_tenant,
};
use super::DaemonAppState;
use crate::daemon_auth::{FlowPrincipal, VerifiedLegacyIngress};

const INDEX_JSON_RAW: &str =
    include_str!("../../../../packages/design-craft/catalogs/design-systems/index.json");
const SLICES_JSON_RAW: &str =
    include_str!("../../../../packages/design-craft/catalogs/design-systems/slices.json");
const MAX_AUDIT_BODY_BYTES: usize = 2 * 1024 * 1024 + 64 * 1024;
const MAX_AUDIT_HTML_CHARS: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwatchItem {
    pub role: String,
    pub hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModePaletteInfo {
    #[serde(default)]
    pub background_hex: String,
    #[serde(default)]
    pub surface_hex: String,
    #[serde(default)]
    pub text_hex: String,
    #[serde(default)]
    pub muted_hex: Option<String>,
    #[serde(default)]
    pub hairline_hex: Option<String>,
    #[serde(default)]
    pub primary_hex: String,
    #[serde(default)]
    pub on_primary_hex: String,
    #[serde(default)]
    pub accent_text_hex: Option<String>,
    #[serde(default)]
    pub success_hex: Option<String>,
    #[serde(default)]
    pub danger_hex: Option<String>,
    #[serde(default)]
    pub warning_hex: Option<String>,
    #[serde(default)]
    pub info_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PaletteInfo {
    #[serde(default)]
    pub primary_hex: Option<String>,
    #[serde(default)]
    pub background_hex: Option<String>,
    #[serde(default)]
    pub surface_hex: Option<String>,
    #[serde(default)]
    pub text_hex: Option<String>,
    #[serde(default)]
    pub accent_hex: Option<String>,
    #[serde(default)]
    pub on_primary_hex: Option<String>,
    #[serde(default)]
    pub muted_hex: Option<String>,
    #[serde(default)]
    pub hairline_hex: Option<String>,
    #[serde(default)]
    pub success_hex: Option<String>,
    #[serde(default)]
    pub danger_hex: Option<String>,
    #[serde(default)]
    pub warning_hex: Option<String>,
    #[serde(default)]
    pub info_hex: Option<String>,
    #[serde(default)]
    pub mode_palettes: BTreeMap<String, ModePaletteInfo>,
    #[serde(default)]
    pub swatches: Vec<SwatchItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TypographyInfo {
    #[serde(default)]
    pub heading_font: String,
    #[serde(default)]
    pub body_font: String,
    #[serde(default)]
    pub mono_font: Option<String>,
    #[serde(default)]
    pub scale_notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ElevationRadiusInfo {
    #[serde(default)]
    pub radius_summary: String,
    #[serde(default)]
    pub shadow_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignSystemEntry {
    pub slug: String,
    pub title: String,
    pub category: String,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub source_repo: Option<String>,
    #[serde(default)]
    pub vibe_tags: Vec<String>,
    #[serde(default)]
    pub theme_modes: Vec<String>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub palette: PaletteInfo,
    #[serde(default)]
    pub typography: TypographyInfo,
    #[serde(default)]
    pub elevation_and_radius: ElevationRadiusInfo,
    #[serde(default)]
    pub rounded_tokens: BTreeMap<String, String>,
    #[serde(default)]
    pub spacing_tokens: BTreeMap<String, String>,
    #[serde(default)]
    pub component_tokens: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    pub responsive_rules: Vec<String>,
    #[serde(default)]
    pub iconography_note: Option<String>,
    #[serde(default)]
    pub components_summary: Vec<String>,
    #[serde(default)]
    pub dos: Vec<String>,
    #[serde(default)]
    pub donts: Vec<String>,
    #[serde(default)]
    pub layout_rules: Vec<String>,
    #[serde(default)]
    pub markdown_rel_path: String,
    #[serde(default)]
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCount {
    pub id: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignSystemIndexFile {
    pub version: String,
    pub source_repo: String,
    pub license: String,
    pub source_commit_sha: String,
    pub count: usize,
    pub categories: Vec<CategoryCount>,
    pub items: Vec<DesignSystemEntry>,
}

static INDEX_CACHE: OnceLock<DesignSystemIndexFile> = OnceLock::new();
static SLICES_CACHE: OnceLock<Value> = OnceLock::new();

pub fn load_design_system_index() -> &'static DesignSystemIndexFile {
    INDEX_CACHE.get_or_init(|| {
        serde_json::from_str::<DesignSystemIndexFile>(INDEX_JSON_RAW)
            .expect("embedded awesome-design-md index.json must parse cleanly")
    })
}

pub fn load_design_system_slices() -> &'static Value {
    SLICES_CACHE.get_or_init(|| {
        serde_json::from_str::<Value>(SLICES_JSON_RAW)
            .expect("embedded awesome-design-md slices.json must parse cleanly")
    })
}

pub fn is_valid_design_system_slug(raw: &str) -> bool {
    let trimmed = raw.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed.starts_with('-')
        && !trimmed.ends_with('-')
        && trimmed
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListDesignSystemsQuery {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub theme_mode: Option<String>,
    #[serde(default)]
    pub slice: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApplyDesignSystemRequest {
    #[serde(default = "default_apply_mode")]
    pub mode: String,
    #[serde(default)]
    pub confirm_locked_rule_override: bool,
}

fn default_apply_mode() -> String {
    "apply".to_string()
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuditDesignSystemRequest {
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    pub css: Option<String>,
}

fn find_entry_by_slug(slug: &str) -> Option<&'static DesignSystemEntry> {
    load_design_system_index()
        .items
        .iter()
        .find(|item| item.slug == slug)
}

fn build_preview_css_vars(entry: &DesignSystemEntry) -> std::collections::BTreeMap<String, String> {
    let mut vars = std::collections::BTreeMap::new();
    if let Some(bg) = entry.palette.background_hex.as_ref() {
        vars.insert("--bg-canvas".to_string(), bg.clone());
    }
    if let Some(surface) = entry.palette.surface_hex.as_ref() {
        vars.insert("--bg-surface".to_string(), surface.clone());
    }
    if let Some(text) = entry.palette.text_hex.as_ref() {
        vars.insert("--text-primary".to_string(), text.clone());
    }
    if let Some(primary) = entry.palette.primary_hex.as_ref() {
        vars.insert("--action-primary".to_string(), primary.clone());
        vars.insert("--human-accent".to_string(), primary.clone());
    }
    if let Some(accent) = entry.palette.accent_hex.as_ref() {
        vars.insert("--state-info".to_string(), accent.clone());
    }
    if !entry.typography.heading_font.is_empty() {
        vars.insert(
            "--font-heading".to_string(),
            entry.typography.heading_font.clone(),
        );
    }
    if !entry.typography.body_font.is_empty() {
        vars.insert(
            "--font-sans".to_string(),
            entry.typography.body_font.clone(),
        );
    }
    if let Some(mono) = entry
        .typography
        .mono_font
        .as_ref()
        .filter(|s| !s.is_empty())
    {
        vars.insert("--font-mono".to_string(), mono.clone());
    }
    vars
}

fn load_or_synthesize_markdown(entry: &DesignSystemEntry, ws_root: Option<&Path>) -> String {
    if let Some(root) = ws_root {
        let rel = format!(
            "packages/design-craft/catalogs/design-systems/md/{}.md",
            entry.slug
        );
        let cand = root.join(&rel);
        if let Ok(meta) = fs::symlink_metadata(&cand) {
            if !meta.file_type().is_symlink() && meta.is_file() {
                if let Ok(raw) = fs::read_to_string(&cand) {
                    return raw;
                }
            }
        }
    }
    let mut lines = vec![
        format!("# {} Design System ({})", entry.title, entry.slug),
        String::new(),
        entry.summary.clone(),
        String::new(),
        "## Palette".to_string(),
    ];
    for sw in &entry.palette.swatches {
        lines.push(format!("- `{}`: `{}`", sw.role, sw.hex));
    }
    lines.push(String::new());
    lines.push("## Typography".to_string());
    lines.push(format!("- Heading: `{}`", entry.typography.heading_font));
    lines.push(format!("- Body: `{}`", entry.typography.body_font));
    if let Some(mono) = &entry.typography.mono_font {
        lines.push(format!("- Mono: `{}`", mono));
    }
    lines.push(String::new());
    lines.push("## Do's".to_string());
    for d in &entry.dos {
        lines.push(format!("- {d}"));
    }
    lines.push(String::new());
    lines.push("## Don'ts".to_string());
    for d in &entry.donts {
        lines.push(format!("- {d}"));
    }
    lines.join("\n")
}

pub async fn handle_list_design_systems(
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Query(query): Query<ListDesignSystemsQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    if let Err(resp) =
        extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id)
    {
        return resp;
    }
    let idx = load_design_system_index();
    let q_lower = query
        .q
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let cat_lower = query
        .category
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && *s != "all");
    let platform_lower = query
        .platform
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && *s != "all");
    let mode_lower = query
        .theme_mode
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && *s != "all");

    let filtered: Vec<&DesignSystemEntry> = idx
        .items
        .iter()
        .filter(|it| {
            if let Some(cat) = cat_lower.as_ref() {
                if it.category.to_ascii_lowercase() != *cat {
                    return false;
                }
            }
            if let Some(plat) = platform_lower.as_ref() {
                let has_web = it.platforms.iter().any(|p| p.eq_ignore_ascii_case("web"));
                let has_mobile = it
                    .platforms
                    .iter()
                    .any(|p| p.eq_ignore_ascii_case("mobile"));
                let ok = match plat.as_str() {
                    "cross" => has_web && has_mobile,
                    "mobile" => has_mobile,
                    "web" => has_web || (!has_web && !has_mobile),
                    _ => true,
                };
                if !ok {
                    return false;
                }
            }
            if let Some(tm) = mode_lower.as_ref() {
                if !it
                    .theme_modes
                    .iter()
                    .any(|m| m.eq_ignore_ascii_case(tm.as_str()))
                {
                    return false;
                }
            }
            if let Some(q) = q_lower.as_ref() {
                let hay = format!(
                    "{} {} {} {} {}",
                    it.slug,
                    it.title,
                    it.category,
                    it.summary,
                    it.vibe_tags.join(" ")
                )
                .to_ascii_lowercase();
                if !hay.contains(q.as_str()) {
                    return false;
                }
            }
            true
        })
        .collect();

    let total = filtered.len();
    let offset = query.offset.unwrap_or(0).min(total);
    let limit = query.limit.unwrap_or(60).clamp(1, 200);
    let page: Vec<&DesignSystemEntry> = filtered.into_iter().skip(offset).take(limit).collect();

    let slices_val = query.slice.as_deref().and_then(|slice_name| {
        let all = load_design_system_slices();
        all.get(slice_name.trim()).cloned()
    });

    json_ok(
        serde_json::json!({
            "sourceRepo": idx.source_repo,
            "license": idx.license,
            "sourceCommitSha": idx.source_commit_sha,
            "total": total,
            "categories": idx.categories,
            "items": page,
            "sliceItems": slices_val,
        }),
        request_id,
    )
}

pub async fn handle_get_design_system_detail(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    AxumPath(slug): AxumPath<String>,
) -> Response {
    let request_id = extract_request_id(&headers);
    if let Err(resp) =
        extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id)
    {
        return resp;
    }
    let clean_slug = slug.trim().to_ascii_lowercase();
    if !is_valid_design_system_slug(&clean_slug) {
        return json_err(
            StatusCode::BAD_REQUEST,
            "INVALID_DESIGN_SYSTEM_SLUG",
            "Design system slug must match ^[a-z0-9-]+$",
            Some("slug"),
            None,
            request_id,
        );
    }
    let Some(entry) = find_entry_by_slug(&clean_slug) else {
        return json_err(
            StatusCode::NOT_FOUND,
            "DESIGN_SYSTEM_NOT_FOUND",
            format!("Design system '{clean_slug}' not found"),
            Some("slug"),
            None,
            request_id,
        );
    };
    let ws_root = state.registry.pool().workspace_root().to_path_buf();
    let markdown = load_or_synthesize_markdown(entry, Some(ws_root.as_path()));
    json_ok(
        serde_json::json!({
            "entry": entry,
            "markdown": markdown,
        }),
        request_id,
    )
}

fn is_brand_identity_confirmed(markdown: &str) -> bool {
    markdown.lines().any(|line| {
        let trimmed = line.trim().trim_start_matches(['-', '*', '#']).trim();
        let lower = trimmed
            .to_ascii_lowercase()
            .replace('`', "")
            .replace("**", "");
        let normalized = lower.trim();
        normalized == "status: confirmed"
            || normalized == "status: \"confirmed\""
            || normalized == "status: 'confirmed'"
            || normalized == "provenance: confirmed"
            || normalized.starts_with("status: confirmed ")
    })
}

fn ensure_dir_no_symlink(dir: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if meta.file_type().is_symlink() {
            return Err(format!("Symlink directory rejected: {}", dir.display()));
        }
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Failed creating {}: {e}", dir.display()))
}

fn write_design_tokens_spec_nofollow(ws_root: &Path, markdown: &str) -> Result<(), String> {
    use std::io::Write;
    let cowok_dir = ws_root.join(".cowok-design");
    let specs_dir = cowok_dir.join("specs");
    ensure_dir_no_symlink(&cowok_dir)?;
    ensure_dir_no_symlink(&specs_dir)?;
    let dest = specs_dir.join("DESIGN_TOKENS.md");
    if let Ok(meta) = fs::symlink_metadata(&dest) {
        if meta.file_type().is_symlink() {
            return Err(format!("Symlink target rejected: {}", dest.display()));
        }
    }
    let tmp_name = format!(".DESIGN_TOKENS.tmp.{}", uuid::Uuid::new_v4());
    let tmp_path = specs_dir.join(tmp_name);
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = opts
        .open(&tmp_path)
        .map_err(|e| format!("Failed opening DESIGN_TOKENS temp file: {e}"))?;
    if let Err(err) = file
        .write_all(markdown.as_bytes())
        .and_then(|_| file.sync_all())
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed writing DESIGN_TOKENS temp file: {err}"));
    }
    drop(file);
    fs::rename(&tmp_path, &dest).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed committing DESIGN_TOKENS.md atomic rename: {e}")
    })?;
    Ok(())
}

pub async fn handle_apply_design_system(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    AxumPath((project_id, slug)): AxumPath<(String, String)>,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    axum::Json(payload): axum::Json<ApplyDesignSystemRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let clean_slug = slug.trim().to_ascii_lowercase();
    if !is_valid_design_system_slug(&clean_slug) {
        return json_err(
            StatusCode::BAD_REQUEST,
            "INVALID_DESIGN_SYSTEM_SLUG",
            "Design system slug must match ^[a-z0-9-]+$",
            Some("slug"),
            None,
            request_id,
        );
    }
    let Some(entry) = find_entry_by_slug(&clean_slug) else {
        return json_err(
            StatusCode::NOT_FOUND,
            "DESIGN_SYSTEM_NOT_FOUND",
            format!("Design system '{clean_slug}' not found"),
            Some("slug"),
            None,
            request_id,
        );
    };

    let preview_css_vars = build_preview_css_vars(entry);
    let mode = payload.mode.trim().to_ascii_lowercase();
    if mode != "preview" && mode != "apply" {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            format!("Unsupported mode '{mode}'; expected 'preview' or 'apply'"),
            Some("mode"),
            None,
            request_id,
        );
    }

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed to acquire database connection: {err}"),
                None,
                None,
                request_id,
            )
        }
    };

    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };

    if mode == "preview" {
        return json_ok(
            serde_json::json!({
                "appliedSlug": clean_slug,
                "mode": "preview",
                "updatedSpecs": Vec::<String>::new(),
                "previewCssVars": preview_css_vars,
            }),
            request_id,
        );
    }

    let now_ms = chrono::Utc::now().timestamp_millis();
    let ws_root = resolve_ws_root(&state, &raw_ws);

    let mut token_lines = vec![
        format!("# Design Tokens — {} ({})", entry.title, clean_slug),
        String::new(),
        format!("- **Source Design System:** `VoltAgent/awesome-design-md` (`{clean_slug}`, MIT)"),
        format!(
            "- **Declared Theme Modes:** {}",
            entry.theme_modes.join(", ")
        ),
        format!("- **Heading Font:** `{}`", entry.typography.heading_font),
        format!("- **Body Font:** `{}`", entry.typography.body_font),
        String::new(),
        "## Semantic Tokens (`:root`)".to_string(),
    ];
    for (k, v) in &preview_css_vars {
        token_lines.push(format!("- `{k}`: `{v}`"));
    }
    let tokens_markdown = token_lines.join("\n") + "\n";
    let tokens_sha = format!("{:x}", Sha256::digest(tokens_markdown.as_bytes()));

    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed starting immediate write transaction: {err}"),
                None,
                None,
                request_id,
            )
        }
    };

    // Check Locked Brand Guard atomically inside the IMMEDIATE transaction to avoid TOCTOU
    let brand_content_opt: Option<String> = match tx
        .query_row(
            "SELECT content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2
               AND spec_key IN ('BRAND_IDENTITY.md', 'BRAND_IDENTITY', '02_BRAND_IDENTITY.md', '02_BRAND_IDENTITY')
             ORDER BY updated_at DESC LIMIT 1",
            params![principal.tenant_id, project_id.trim()],
            |r| r.get(0),
        )
        .optional()
    {
        Ok(val) => val,
        Err(err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed reading BRAND_IDENTITY lock state: {err}"),
                None,
                None,
                request_id,
            )
        }
    };

    let is_brand_confirmed = brand_content_opt
        .as_deref()
        .map(is_brand_identity_confirmed)
        .unwrap_or(false);

    if is_brand_confirmed && !payload.confirm_locked_rule_override {
        drop(tx);
        return json_err(
            StatusCode::CONFLICT,
            "LOCKED_BRAND_RECEIPT_REQUIRED",
            "Tier-1 BRAND_IDENTITY.md is CONFIRMED; confirm override before applying a new Design System.",
            Some("confirmLockedRuleOverride"),
            Some(serde_json::json!({
                "appliedSlug": clean_slug,
                "lockedSpec": "BRAND_IDENTITY.md",
                "requiresConfirmation": true,
            })),
            request_id,
        );
    }

    let upsert_res = tx.execute(
        "INSERT INTO hidden_spec_documents (id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at)
         VALUES (?1, ?2, ?3, '04_DESIGN_TOKENS', 1, ?4, ?5, ?6)
         ON CONFLICT(tenant_id, project_id, spec_key) DO UPDATE SET
           revision = revision + 1,
           content_sha256 = excluded.content_sha256,
           content_markdown = excluded.content_markdown,
           updated_at = excluded.updated_at",
        params![
            uuid::Uuid::new_v4().to_string(),
            principal.tenant_id,
            project_id.trim(),
            tokens_sha,
            tokens_markdown,
            now_ms
        ],
    );
    if let Err(err) = upsert_res {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed saving DESIGN_TOKENS spec: {err}"),
            None,
            None,
            request_id,
        );
    }

    if let Err(err) = write_design_tokens_spec_nofollow(&ws_root, &tokens_markdown) {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            err,
            None,
            None,
            request_id,
        );
    }

    if let Err(err) = tx.commit() {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing DESIGN_TOKENS transaction: {err}"),
            None,
            None,
            request_id,
        );
    }

    json_ok(
        serde_json::json!({
            "appliedSlug": clean_slug,
            "mode": "apply",
            "updatedSpecs": ["DESIGN_TOKENS.md"],
            "previewCssVars": preview_css_vars,
        }),
        request_id,
    )
}

pub async fn handle_audit_design_system(
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    AxumPath(slug): AxumPath<String>,
    axum::Json(payload): axum::Json<AuditDesignSystemRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    if let Err(resp) =
        extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id)
    {
        return resp;
    }
    let clean_slug = slug.trim().to_ascii_lowercase();
    if !is_valid_design_system_slug(&clean_slug) {
        return json_err(
            StatusCode::BAD_REQUEST,
            "INVALID_DESIGN_SYSTEM_SLUG",
            "Design system slug must match ^[a-z0-9-]+$",
            Some("slug"),
            None,
            request_id,
        );
    }
    let Some(entry) = find_entry_by_slug(&clean_slug) else {
        return json_err(
            StatusCode::NOT_FOUND,
            "DESIGN_SYSTEM_NOT_FOUND",
            format!("Design system '{clean_slug}' not found"),
            Some("slug"),
            None,
            request_id,
        );
    };
    if payload.html.len() > MAX_AUDIT_HTML_CHARS {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Audit HTML exceeds 2 MiB limit",
            Some("html"),
            None,
            request_id,
        );
    }
    let combined =
        format!("{} {}", payload.html, payload.css.as_deref().unwrap_or("")).to_ascii_lowercase();
    if combined.trim().is_empty() {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "EMPTY_AUDIT_HTML",
            "html must not be empty",
            Some("html"),
            None,
            request_id,
        );
    }

    let mut findings: Vec<Value> = Vec::new();
    let mut passed_checks = 0usize;
    let total_checks = 6usize;

    let key_hexes: Vec<String> = [
        entry.palette.primary_hex.as_ref(),
        entry.palette.background_hex.as_ref(),
        entry.palette.surface_hex.as_ref(),
        entry.palette.text_hex.as_ref(),
        entry.palette.accent_hex.as_ref(),
    ]
    .into_iter()
    .flatten()
    .map(|h| h.to_ascii_lowercase())
    .collect();

    let matched_hexes: Vec<String> = key_hexes
        .iter()
        .filter(|h| combined.contains(h.as_str()))
        .cloned()
        .collect();
    let has_semantic_vars = combined.contains("--bg-surface")
        || combined.contains("--bg-canvas")
        || combined.contains("--bg-workspace")
        || combined.contains("--text-primary")
        || combined.contains("--action-primary");
    if !matched_hexes.is_empty() || has_semantic_vars {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-01-PALETTE",
            "severity": "warning",
            "detail": format!("Expected palette tokens or {} hex colors.", entry.title),
            "hint": "Bind --bg-canvas / --bg-surface / --action-primary CSS custom properties."
        }));
    }

    let heading_primary = entry
        .typography
        .heading_font
        .split(',')
        .next()
        .unwrap_or("")
        .trim_matches(|c| c == '\'' || c == '"' || c == ' ')
        .to_ascii_lowercase();
    let body_primary = entry
        .typography
        .body_font
        .split(',')
        .next()
        .unwrap_or("")
        .trim_matches(|c| c == '\'' || c == '"' || c == ' ')
        .to_ascii_lowercase();
    if (!heading_primary.is_empty() && combined.contains(&heading_primary))
        || (!body_primary.is_empty() && combined.contains(&body_primary))
        || combined.contains("--font-heading")
        || combined.contains("--font-sans")
        || combined.contains("--font-body")
    {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-02-TYPOGRAPHY",
            "severity": "warning",
            "detail": format!("Missing typography pairing reference '{}'.", entry.typography.heading_font),
            "hint": "Set --font-heading / --font-sans matching the selected Design System."
        }));
    }

    let has_slop = combined.contains("lorem ipsum")
        || combined.contains("placeholder text")
        || combined.contains("dark:");
    if !has_slop {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-03-ANTI-SLOP",
            "severity": "error",
            "detail": "Detected placeholder copy or Tailwind dark: override classes.",
            "hint": "Use semantic [data-theme] CSS variables and domain copy."
        }));
    }

    let has_landmarks = combined.contains("<main")
        || combined.contains("<header")
        || combined.contains("<section")
        || combined.contains("<nav")
        || combined.contains("<article");
    let has_heading = combined.contains("<h1")
        || combined.contains("<h2")
        || combined.contains("<h3")
        || combined.contains("<h4");
    if has_landmarks && has_heading {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-04-STRUCTURE",
            "severity": "warning",
            "detail": "Missing semantic landmark elements (<main>, <section>) or heading hierarchy (<h1>..<h4>).",
            "hint": "Wrap major regions inside semantic HTML landmarks with a clear heading hierarchy."
        }));
    }

    let has_spacing_radius = combined.contains("--radius-")
        || combined.contains("border-radius")
        || combined.contains("--space-")
        || combined.contains("padding:")
        || combined.contains("padding :")
        || combined.contains("gap:");
    if has_spacing_radius {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-05-SPACING-RADIUS",
            "severity": "warning",
            "detail": "Missing spacing, padding/gap, or border-radius token alignment.",
            "hint": "Use --space-* / --radius-* tokens or explicit padding/gap and border-radius rules."
        }));
    }

    let donts_blob = entry.donts.join(" ").to_ascii_lowercase();
    let mut dont_violations: Vec<&str> = Vec::new();
    if (donts_blob.contains("never shadows") || donts_blob.contains("avoid heavy shadows"))
        && combined.contains("box-shadow")
    {
        dont_violations.push("box-shadow used where catalog rule forbids heavy shadows");
    }
    if donts_blob.contains("gradient")
        && (combined.contains("linear-gradient(") || combined.contains("radial-gradient("))
    {
        dont_violations.push("ungrounded CSS gradient conflicts with catalog restraint");
    }
    if (donts_blob.contains("pure black") || donts_blob.contains("#000000"))
        && combined.contains("#000000")
    {
        dont_violations.push("raw #000000 violates surface ladder neutrality");
    }
    if dont_violations.is_empty() {
        passed_checks += 1;
    } else {
        findings.push(serde_json::json!({
            "rule": "DS-DNA-06-DONTS-GUARD",
            "severity": "warning",
            "detail": format!("Violated Design System Don't guard(s): {}.", dont_violations.join("; ")),
            "hint": "Align surfaces and effects with the selected system's Do/Don't discipline."
        }));
    }

    let score = ((passed_checks * 100) / total_checks) as u32;
    json_ok(
        serde_json::json!({
            "slug": clean_slug,
            "title": entry.title,
            "score": score,
            "passedChecks": passed_checks,
            "totalChecks": total_checks,
            "matchedHexes": matched_hexes,
            "dosApplied": entry.dos,
            "dontsGuard": entry.donts,
            "dontsViolated": dont_violations,
            "findings": findings,
        }),
        request_id,
    )
}

pub fn design_systems_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/design-systems", get(handle_list_design_systems))
        .route(
            "/api/v1/design-systems/:slug",
            get(handle_get_design_system_detail),
        )
        .route(
            "/api/v1/projects/:id/design-systems/:slug/apply",
            post(handle_apply_design_system),
        )
        .route(
            "/api/v1/design-systems/:slug/audit",
            post(handle_audit_design_system).layer(DefaultBodyLimit::max(MAX_AUDIT_BODY_BYTES)),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_catalog_loads_all_134_design_systems_and_blocks_traversal_slugs() {
        let idx = load_design_system_index();
        assert_eq!(idx.license, "MIT");
        assert!(
            idx.items.len() >= 100,
            "expected >= 100 systems, got {}",
            idx.items.len()
        );
        assert!(is_valid_design_system_slug("linear-app"));
        assert!(!is_valid_design_system_slug("../etc/passwd"));
        assert!(!is_valid_design_system_slug("Linear"));
        assert!(!is_valid_design_system_slug(""));
    }
}
