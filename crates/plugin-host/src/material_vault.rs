// @story 17.2
// @implements AC-03, AC-04 (V42 4-Scope Material Vault CRUD with TransactionBehavior::Immediate, Tenant Isolation & mXSS SVG/HTML Sanitization)
//! Persistence & validation layer for Story 17.2 `V42` Material Vaults:
//! - `project_custom_materials` (project-scoped custom FX, combos, SVG icons, chart/table presets, Quick Variations)
//! - `user_global_materials` (user-starred reusable materials across all projects)

use chrono::Utc;
use html_forge::patcher::sanitize_fragment_with_profile;
use html_forge::SanitizeProfile;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

pub const V42_MATERIAL_VAULT_DDL: &str = include_str!(
    "../../spec-registry/migrations/V42__story_17_2_composable_fx_and_material_vaults.sql"
);

pub const MAX_MATERIAL_PAYLOAD_BYTES: usize = 64 * 1024;
pub const MAX_MATERIAL_SVG_BYTES: usize = 16 * 1024;
pub const MAX_ALLOWED_CONTEXTS: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MaterialKind {
    FxSingle,
    FxCombo,
    IconSvg,
    ChartPreset,
    TablePreset,
    QuickVariation,
}

impl MaterialKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::FxSingle => "fx_single",
            Self::FxCombo => "fx_combo",
            Self::IconSvg => "icon_svg",
            Self::ChartPreset => "chart_preset",
            Self::TablePreset => "table_preset",
            Self::QuickVariation => "quick_variation",
        }
    }

    pub fn parse_strict(raw: &str) -> Result<Self, MaterialVaultError> {
        match raw.trim() {
            "fx_single" => Ok(Self::FxSingle),
            "fx_combo" => Ok(Self::FxCombo),
            "icon_svg" => Ok(Self::IconSvg),
            "chart_preset" => Ok(Self::ChartPreset),
            "table_preset" => Ok(Self::TablePreset),
            "quick_variation" => Ok(Self::QuickVariation),
            other => Err(MaterialVaultError::InvalidMaterialKind(other.to_string())),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MaterialFxChannel {
    Entrance,
    Hover,
    AmbientParticles3d,
    BorderGlow,
    DataInteractive,
    Combo,
}

impl MaterialFxChannel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Entrance => "entrance",
            Self::Hover => "hover",
            Self::AmbientParticles3d => "ambient_particles_3d",
            Self::BorderGlow => "border_glow",
            Self::DataInteractive => "data_interactive",
            Self::Combo => "combo",
        }
    }

    pub fn parse_strict(raw: &str) -> Result<Self, MaterialVaultError> {
        match raw.trim() {
            "entrance" => Ok(Self::Entrance),
            "hover" => Ok(Self::Hover),
            "ambient_particles_3d" => Ok(Self::AmbientParticles3d),
            "border_glow" => Ok(Self::BorderGlow),
            "data_interactive" => Ok(Self::DataInteractive),
            "combo" => Ok(Self::Combo),
            other => Err(MaterialVaultError::InvalidFxChannel(other.to_string())),
        }
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum MaterialVaultError {
    #[error("INVALID_MATERIAL_SLUG: '{0}' must match ^[a-z0-9][a-z0-9_-]{{0,63}}$")]
    InvalidSlug(String),
    #[error("INVALID_MATERIAL_KIND: unsupported materialKind '{0}'")]
    InvalidMaterialKind(String),
    #[error("INVALID_FX_CHANNEL: unsupported fxChannel '{0}'")]
    InvalidFxChannel(String),
    #[error("VALIDATION_ERROR: {0}")]
    Validation(String),
    #[error("MXSS_PAYLOAD_BLOCKED: {0}")]
    UnsafeMarkup(String),
    #[error("STORAGE_ERROR: {0}")]
    Storage(String),
}

impl MaterialVaultError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidSlug(_) => "INVALID_MATERIAL_SLUG",
            Self::InvalidMaterialKind(_) => "INVALID_MATERIAL_KIND",
            Self::InvalidFxChannel(_) => "INVALID_FX_CHANNEL",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::UnsafeMarkup(_) => "MXSS_PAYLOAD_BLOCKED",
            Self::Storage(_) => "STORAGE_ERROR",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCustomMaterialRecord {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub plain_description: String,
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    pub fx_channel: MaterialFxChannel,
    pub allowed_contexts: Vec<String>,
    pub payload: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_ff_id: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserGlobalMaterialRecord {
    pub id: String,
    pub tenant_id: String,
    pub owner_user_id: String,
    pub slug: String,
    pub title: String,
    pub plain_description: String,
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    pub fx_channel: MaterialFxChannel,
    pub allowed_contexts: Vec<String>,
    pub payload: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_project_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertProjectMaterialInput {
    pub tenant_id: String,
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub plain_description: String,
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    pub fx_channel: MaterialFxChannel,
    #[serde(default)]
    pub allowed_contexts: Vec<String>,
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_ff_id: Option<String>,
    #[serde(default)]
    pub created_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertUserGlobalMaterialInput {
    pub tenant_id: String,
    pub owner_user_id: String,
    pub slug: String,
    pub title: String,
    pub plain_description: String,
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    pub fx_channel: MaterialFxChannel,
    #[serde(default)]
    pub allowed_contexts: Vec<String>,
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_project_id: Option<String>,
}

pub fn ensure_v42_tables(conn: &Connection) -> Result<(), MaterialVaultError> {
    conn.execute_batch(V42_MATERIAL_VAULT_DDL)
        .map_err(|e| MaterialVaultError::Storage(format!("ensure_v42_tables failed: {e}")))
}

pub fn validate_material_slug(slug: &str) -> Result<String, MaterialVaultError> {
    let trimmed = slug.trim();
    let bytes = trimmed.as_bytes();
    let ok_len = !bytes.is_empty() && bytes.len() <= 64;
    let ok_first = bytes
        .first()
        .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    let ok_rest = bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_');
    if !(ok_len && ok_first && ok_rest) {
        return Err(MaterialVaultError::InvalidSlug(slug.to_string()));
    }
    Ok(trimmed.to_string())
}

fn validate_non_empty_bounded(
    value: &str,
    field: &str,
    max_chars: usize,
) -> Result<String, MaterialVaultError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(MaterialVaultError::Validation(format!(
            "{field} cannot be empty"
        )));
    }
    if trimmed.chars().count() > max_chars {
        return Err(MaterialVaultError::Validation(format!(
            "{field} exceeds {max_chars} characters"
        )));
    }
    Ok(trimmed.to_string())
}

fn sanitize_allowed_contexts(raw: &[String]) -> Result<Vec<String>, MaterialVaultError> {
    if raw.len() > MAX_ALLOWED_CONTEXTS {
        return Err(MaterialVaultError::Validation(format!(
            "allowedContexts exceeds max {MAX_ALLOWED_CONTEXTS}"
        )));
    }
    let mut out = Vec::with_capacity(raw.len());
    for ctx in raw {
        let trimmed = ctx.trim().to_ascii_lowercase();
        if trimmed.is_empty() || trimmed.len() > 48 {
            continue;
        }
        if !trimmed
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
        {
            return Err(MaterialVaultError::Validation(format!(
                "Invalid allowedContext token '{ctx}'"
            )));
        }
        if !out.contains(&trimmed) {
            out.push(trimmed);
        }
    }
    Ok(out)
}

/// Strictly sanitizes custom `<svg>` or HTML fragments against stored XSS / mXSS payloads.
pub fn sanitize_material_markup(
    raw: &str,
    require_svg_root: bool,
) -> Result<String, MaterialVaultError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(MaterialVaultError::UnsafeMarkup(
            "Empty SVG/HTML markup payload".to_string(),
        ));
    }
    if trimmed.len() > MAX_MATERIAL_SVG_BYTES {
        return Err(MaterialVaultError::UnsafeMarkup(format!(
            "Markup payload {} bytes exceeds {} byte limit",
            trimmed.len(),
            MAX_MATERIAL_SVG_BYTES
        )));
    }
    let lower = trimmed.to_ascii_lowercase();
    for forbidden in [
        "<script",
        "javascript:",
        "vbscript:",
        "<foreignobject",
        "<iframe",
        "<object",
        "<embed",
        "data:text/html",
        "data:application/xhtml+xml",
    ] {
        if lower.contains(forbidden) {
            return Err(MaterialVaultError::UnsafeMarkup(format!(
                "Forbidden construct '{forbidden}' detected in material markup"
            )));
        }
    }
    if require_svg_root && !lower.contains("<svg") {
        return Err(MaterialVaultError::UnsafeMarkup(
            "icon_svg payload must contain a valid <svg> root element".to_string(),
        ));
    }
    let sanitized =
        sanitize_fragment_with_profile(trimmed, SanitizeProfile::AppPreview).map_err(|e| {
            MaterialVaultError::UnsafeMarkup(format!("mXSS sanitizer rejected payload: {e}"))
        })?;
    let sanitized_lower = sanitized.to_ascii_lowercase();
    if sanitized_lower.contains("<script")
        || sanitized_lower.contains("javascript:")
        || sanitized_lower.contains("<foreignobject")
    {
        return Err(MaterialVaultError::UnsafeMarkup(
            "Unsafe construct persisted after sanitization".to_string(),
        ));
    }
    if require_svg_root && !sanitized_lower.contains("<svg") {
        return Err(MaterialVaultError::UnsafeMarkup(
            "Sanitized icon_svg payload does not retain a valid <svg> element".to_string(),
        ));
    }
    Ok(sanitized)
}

fn sanitize_payload_value(
    kind: MaterialKind,
    payload: &serde_json::Value,
) -> Result<(serde_json::Value, String), MaterialVaultError> {
    let mut cloned = payload.clone();
    sanitize_json_markup_recursive(&mut cloned, kind)?;
    if kind == MaterialKind::IconSvg {
        let has_svg = cloned.as_object().is_some_and(|obj| {
            ["svg", "iconSvg", "customSvg", "icon_svg", "custom_svg"]
                .iter()
                .any(|k| obj.get(*k).and_then(|v| v.as_str()).is_some())
        });
        if !has_svg {
            return Err(MaterialVaultError::Validation(
                "icon_svg material payload must include an 'svg' or 'iconSvg' string field"
                    .to_string(),
            ));
        }
    }
    let serialized = serde_json::to_string(&cloned)
        .map_err(|e| MaterialVaultError::Validation(format!("Invalid payload JSON: {e}")))?;
    if serialized.len() > MAX_MATERIAL_PAYLOAD_BYTES {
        return Err(MaterialVaultError::Validation(format!(
            "payloadJson {} bytes exceeds max {} bytes",
            serialized.len(),
            MAX_MATERIAL_PAYLOAD_BYTES
        )));
    }
    Ok((cloned, serialized))
}

fn sanitize_json_markup_recursive(
    val: &mut serde_json::Value,
    kind: MaterialKind,
) -> Result<(), MaterialVaultError> {
    match val {
        serde_json::Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                let kl = k.to_ascii_lowercase();
                let is_svg_key = matches!(
                    kl.as_str(),
                    "svg" | "iconsvg" | "icon_svg" | "customsvg" | "custom_svg"
                );
                let is_html_key = matches!(
                    kl.as_str(),
                    "html" | "patchhtml" | "patch_html" | "markup" | "snippet"
                );
                if (is_svg_key || is_html_key) && v.is_string() {
                    if let Some(raw_str) = v.as_str() {
                        let clean = sanitize_material_markup(
                            raw_str,
                            is_svg_key && kind == MaterialKind::IconSvg,
                        )?;
                        *v = serde_json::Value::String(clean);
                    }
                } else {
                    sanitize_json_markup_recursive(v, kind)?;
                }
            }
        }
        serde_json::Value::Array(items) => {
            for item in items.iter_mut() {
                sanitize_json_markup_recursive(item, kind)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// Atomically upserts a project-scoped custom material (`project_custom_materials`)
/// using `TransactionBehavior::Immediate` with strict `tenant_id` scoping.
pub fn upsert_project_material(
    conn: &mut Connection,
    input: &UpsertProjectMaterialInput,
) -> Result<ProjectCustomMaterialRecord, MaterialVaultError> {
    let tenant_id = validate_non_empty_bounded(&input.tenant_id, "tenantId", 128)?;
    let project_id = validate_non_empty_bounded(&input.project_id, "projectId", 128)?;
    let slug = validate_material_slug(&input.slug)?;
    let title = validate_non_empty_bounded(&input.title, "title", 120)?;
    let plain_description =
        validate_non_empty_bounded(&input.plain_description, "plainDescription", 400)?;
    let prompt_term = validate_non_empty_bounded(&input.prompt_term, "promptTerm", 160)?;
    let allowed_contexts = sanitize_allowed_contexts(&input.allowed_contexts)?;
    let allowed_contexts_json = serde_json::to_string(&allowed_contexts)
        .map_err(|e| MaterialVaultError::Validation(format!("Serialize allowedContexts: {e}")))?;
    let (sanitized_payload, payload_json) =
        sanitize_payload_value(input.material_kind, &input.payload)?;
    let source_ff_id = input
        .source_ff_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string);
    let created_by = input
        .created_by
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .unwrap_or("human")
        .to_string();

    let now_ms = Utc::now().timestamp_millis();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| MaterialVaultError::Storage(format!("begin immediate tx: {e}")))?;

    let existing: Option<(String, i64)> = tx
        .query_row(
            "SELECT id, created_at FROM project_custom_materials
             WHERE tenant_id = ?1 AND project_id = ?2 AND slug = ?3",
            params![tenant_id, project_id, slug],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| MaterialVaultError::Storage(format!("lookup project material: {e}")))?;

    let (id, created_at) = existing.unwrap_or_else(|| (Uuid::new_v4().to_string(), now_ms));

    tx.execute(
        "INSERT INTO project_custom_materials (
            id, tenant_id, project_id, slug, title, plain_description, prompt_term,
            material_kind, fx_channel, allowed_contexts_json, payload_json,
            source_ff_id, created_by, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(tenant_id, project_id, slug) DO UPDATE SET
            title = excluded.title,
            plain_description = excluded.plain_description,
            prompt_term = excluded.prompt_term,
            material_kind = excluded.material_kind,
            fx_channel = excluded.fx_channel,
            allowed_contexts_json = excluded.allowed_contexts_json,
            payload_json = excluded.payload_json,
            source_ff_id = excluded.source_ff_id,
            updated_at = excluded.updated_at",
        params![
            id,
            tenant_id,
            project_id,
            slug,
            title,
            plain_description,
            prompt_term,
            input.material_kind.as_str(),
            input.fx_channel.as_str(),
            allowed_contexts_json,
            payload_json,
            source_ff_id,
            created_by,
            created_at,
            now_ms,
        ],
    )
    .map_err(|e| MaterialVaultError::Storage(format!("upsert project material: {e}")))?;

    tx.commit()
        .map_err(|e| MaterialVaultError::Storage(format!("commit project material: {e}")))?;

    Ok(ProjectCustomMaterialRecord {
        id,
        tenant_id,
        project_id,
        slug,
        title,
        plain_description,
        prompt_term,
        material_kind: input.material_kind,
        fx_channel: input.fx_channel,
        allowed_contexts,
        payload: sanitized_payload,
        source_ff_id,
        created_by,
        created_at,
        updated_at: now_ms,
    })
}

/// Lists project-scoped custom materials strictly filtered by `(tenant_id, project_id)`
/// and optional `material_kind`.
pub fn list_project_materials(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    material_kind: Option<MaterialKind>,
) -> Result<Vec<ProjectCustomMaterialRecord>, MaterialVaultError> {
    let sql = if material_kind.is_some() {
        "SELECT id, tenant_id, project_id, slug, title, plain_description, prompt_term,
                material_kind, fx_channel, allowed_contexts_json, payload_json,
                source_ff_id, created_by, created_at, updated_at
         FROM project_custom_materials
         WHERE tenant_id = ?1 AND project_id = ?2 AND material_kind = ?3
         ORDER BY updated_at DESC, slug ASC"
    } else {
        "SELECT id, tenant_id, project_id, slug, title, plain_description, prompt_term,
                material_kind, fx_channel, allowed_contexts_json, payload_json,
                source_ff_id, created_by, created_at, updated_at
         FROM project_custom_materials
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY updated_at DESC, slug ASC"
    };

    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| MaterialVaultError::Storage(format!("prepare list_project_materials: {e}")))?;
    let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<ProjectCustomMaterialRecord> {
        let kind_str: String = row.get(7)?;
        let ch_str: String = row.get(8)?;
        let ctx_json: String = row.get(9)?;
        let payload_str: String = row.get(10)?;
        Ok(ProjectCustomMaterialRecord {
            id: row.get(0)?,
            tenant_id: row.get(1)?,
            project_id: row.get(2)?,
            slug: row.get(3)?,
            title: row.get(4)?,
            plain_description: row.get(5)?,
            prompt_term: row.get(6)?,
            material_kind: MaterialKind::parse_strict(&kind_str).unwrap_or(MaterialKind::FxSingle),
            fx_channel: MaterialFxChannel::parse_strict(&ch_str)
                .unwrap_or(MaterialFxChannel::Entrance),
            allowed_contexts: serde_json::from_str(&ctx_json).unwrap_or_default(),
            payload: serde_json::from_str(&payload_str).unwrap_or_else(|_| serde_json::json!({})),
            source_ff_id: row.get(11)?,
            created_by: row.get(12)?,
            created_at: row.get(13)?,
            updated_at: row.get(14)?,
        })
    };

    let rows = if let Some(kind) = material_kind {
        stmt.query_map(params![tenant_id, project_id, kind.as_str()], map_row)
            .map_err(|e| MaterialVaultError::Storage(format!("query project materials: {e}")))?
            .collect::<Result<Vec<_>, _>>()
    } else {
        stmt.query_map(params![tenant_id, project_id], map_row)
            .map_err(|e| MaterialVaultError::Storage(format!("query project materials: {e}")))?
            .collect::<Result<Vec<_>, _>>()
    }
    .map_err(|e| MaterialVaultError::Storage(format!("collect project materials: {e}")))?;

    Ok(rows)
}

/// Deletes a project-scoped custom material strictly scoped by `(tenant_id, project_id, slug)`.
pub fn delete_project_material(
    conn: &mut Connection,
    tenant_id: &str,
    project_id: &str,
    slug: &str,
) -> Result<bool, MaterialVaultError> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| MaterialVaultError::Storage(format!("begin delete project material: {e}")))?;
    let affected = tx
        .execute(
            "DELETE FROM project_custom_materials
             WHERE tenant_id = ?1 AND project_id = ?2 AND slug = ?3",
            params![tenant_id, project_id, slug],
        )
        .map_err(|e| MaterialVaultError::Storage(format!("delete project material: {e}")))?;
    tx.commit()
        .map_err(|e| MaterialVaultError::Storage(format!("commit delete project material: {e}")))?;
    Ok(affected > 0)
}

/// Atomically upserts a user-global reusable material (`user_global_materials`)
/// using `TransactionBehavior::Immediate` with strict `(tenant_id, owner_user_id)` scoping.
pub fn upsert_user_global_material(
    conn: &mut Connection,
    input: &UpsertUserGlobalMaterialInput,
) -> Result<UserGlobalMaterialRecord, MaterialVaultError> {
    let tenant_id = validate_non_empty_bounded(&input.tenant_id, "tenantId", 128)?;
    let owner_user_id = validate_non_empty_bounded(&input.owner_user_id, "ownerUserId", 128)?;
    let slug = validate_material_slug(&input.slug)?;
    let title = validate_non_empty_bounded(&input.title, "title", 120)?;
    let plain_description =
        validate_non_empty_bounded(&input.plain_description, "plainDescription", 400)?;
    let prompt_term = validate_non_empty_bounded(&input.prompt_term, "promptTerm", 160)?;
    let allowed_contexts = sanitize_allowed_contexts(&input.allowed_contexts)?;
    let allowed_contexts_json = serde_json::to_string(&allowed_contexts)
        .map_err(|e| MaterialVaultError::Validation(format!("Serialize allowedContexts: {e}")))?;
    let (sanitized_payload, payload_json) =
        sanitize_payload_value(input.material_kind, &input.payload)?;
    let source_project_id = input
        .source_project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string);

    let now_ms = Utc::now().timestamp_millis();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| MaterialVaultError::Storage(format!("begin immediate tx: {e}")))?;

    let existing: Option<(String, i64)> = tx
        .query_row(
            "SELECT id, created_at FROM user_global_materials
             WHERE tenant_id = ?1 AND owner_user_id = ?2 AND slug = ?3",
            params![tenant_id, owner_user_id, slug],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| MaterialVaultError::Storage(format!("lookup user global material: {e}")))?;

    let (id, created_at) = existing.unwrap_or_else(|| (Uuid::new_v4().to_string(), now_ms));

    tx.execute(
        "INSERT INTO user_global_materials (
            id, tenant_id, owner_user_id, slug, title, plain_description, prompt_term,
            material_kind, fx_channel, allowed_contexts_json, payload_json,
            source_project_id, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(tenant_id, owner_user_id, slug) DO UPDATE SET
            title = excluded.title,
            plain_description = excluded.plain_description,
            prompt_term = excluded.prompt_term,
            material_kind = excluded.material_kind,
            fx_channel = excluded.fx_channel,
            allowed_contexts_json = excluded.allowed_contexts_json,
            payload_json = excluded.payload_json,
            source_project_id = excluded.source_project_id,
            updated_at = excluded.updated_at",
        params![
            id,
            tenant_id,
            owner_user_id,
            slug,
            title,
            plain_description,
            prompt_term,
            input.material_kind.as_str(),
            input.fx_channel.as_str(),
            allowed_contexts_json,
            payload_json,
            source_project_id,
            created_at,
            now_ms,
        ],
    )
    .map_err(|e| MaterialVaultError::Storage(format!("upsert user global material: {e}")))?;

    tx.commit()
        .map_err(|e| MaterialVaultError::Storage(format!("commit user global material: {e}")))?;

    Ok(UserGlobalMaterialRecord {
        id,
        tenant_id,
        owner_user_id,
        slug,
        title,
        plain_description,
        prompt_term,
        material_kind: input.material_kind,
        fx_channel: input.fx_channel,
        allowed_contexts,
        payload: sanitized_payload,
        source_project_id,
        created_at,
        updated_at: now_ms,
    })
}

/// Lists user-global materials strictly scoped by `tenant_id` and optional `owner_user_id`.
pub fn list_user_global_materials(
    conn: &Connection,
    tenant_id: &str,
    owner_user_id: Option<&str>,
    material_kind: Option<MaterialKind>,
) -> Result<Vec<UserGlobalMaterialRecord>, MaterialVaultError> {
    let mut sql = String::from(
        "SELECT id, tenant_id, owner_user_id, slug, title, plain_description, prompt_term,
                material_kind, fx_channel, allowed_contexts_json, payload_json,
                source_project_id, created_at, updated_at
         FROM user_global_materials
         WHERE tenant_id = ?1",
    );
    let mut bind_values: Vec<String> = vec![tenant_id.to_string()];
    if let Some(owner) = owner_user_id.map(str::trim).filter(|s| !s.is_empty()) {
        bind_values.push(owner.to_string());
        sql.push_str(&format!(" AND owner_user_id = ?{}", bind_values.len()));
    }
    if let Some(kind) = material_kind {
        bind_values.push(kind.as_str().to_string());
        sql.push_str(&format!(" AND material_kind = ?{}", bind_values.len()));
    }
    sql.push_str(" ORDER BY updated_at DESC, slug ASC");

    let mut stmt = conn.prepare(&sql).map_err(|e| {
        MaterialVaultError::Storage(format!("prepare list_user_global_materials: {e}"))
    })?;

    let rows = stmt
        .query_map(rusqlite::params_from_iter(bind_values.iter()), |row| {
            let kind_str: String = row.get(7)?;
            let ch_str: String = row.get(8)?;
            let ctx_json: String = row.get(9)?;
            let payload_str: String = row.get(10)?;
            Ok(UserGlobalMaterialRecord {
                id: row.get(0)?,
                tenant_id: row.get(1)?,
                owner_user_id: row.get(2)?,
                slug: row.get(3)?,
                title: row.get(4)?,
                plain_description: row.get(5)?,
                prompt_term: row.get(6)?,
                material_kind: MaterialKind::parse_strict(&kind_str)
                    .unwrap_or(MaterialKind::FxSingle),
                fx_channel: MaterialFxChannel::parse_strict(&ch_str)
                    .unwrap_or(MaterialFxChannel::Entrance),
                allowed_contexts: serde_json::from_str(&ctx_json).unwrap_or_default(),
                payload: serde_json::from_str(&payload_str)
                    .unwrap_or_else(|_| serde_json::json!({})),
                source_project_id: row.get(11)?,
                created_at: row.get(12)?,
                updated_at: row.get(13)?,
            })
        })
        .map_err(|e| MaterialVaultError::Storage(format!("query user global materials: {e}")))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| MaterialVaultError::Storage(format!("collect user global materials: {e}")))?;

    Ok(rows)
}

/// Deletes a user-global material strictly scoped by `(tenant_id, owner_user_id, slug)`.
pub fn delete_user_global_material(
    conn: &mut Connection,
    tenant_id: &str,
    owner_user_id: &str,
    slug: &str,
) -> Result<bool, MaterialVaultError> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| MaterialVaultError::Storage(format!("begin delete user global: {e}")))?;
    let affected = tx
        .execute(
            "DELETE FROM user_global_materials
             WHERE tenant_id = ?1 AND owner_user_id = ?2 AND slug = ?3",
            params![tenant_id, owner_user_id, slug],
        )
        .map_err(|e| MaterialVaultError::Storage(format!("delete user global: {e}")))?;
    tx.commit()
        .map_err(|e| MaterialVaultError::Storage(format!("commit delete user global: {e}")))?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use spec_registry::{SqlitePool, SqliteWalConfig};
    use tempfile::tempdir;

    fn open_test_pool(dir: &std::path::Path) -> SqlitePool {
        SqlitePool::open_wal(SqliteWalConfig::new(
            dir.join(".cowok-design/cowok-design.sqlite3"),
            dir,
        ))
        .expect("open wal")
    }

    #[test]
    fn crud_project_and_user_global_materials_with_tenant_isolation() {
        let dir = tempdir().expect("tempdir");
        let pool = open_test_pool(dir.path());
        let mut conn = pool.connection().expect("conn");

        let saved_proj = upsert_project_material(
            &mut conn,
            &UpsertProjectMaterialInput {
                tenant_id: "tenant-a".to_string(),
                project_id: "proj-1".to_string(),
                slug: "hero-spotlight-combo".to_string(),
                title: "Hero Spotlight + Tilt".to_string(),
                plain_description: "Combines entrance reveal-up with pointer spotlight".to_string(),
                prompt_term: "hero spotlight combo".to_string(),
                material_kind: MaterialKind::FxCombo,
                fx_channel: MaterialFxChannel::Combo,
                allowed_contexts: vec!["hero".to_string(), "card".to_string()],
                payload: serde_json::json!({
                    "channels": [
                        { "channel": "entrance", "fxId": "reveal-up" },
                        { "channel": "hover", "fxId": "spotlight" }
                    ]
                }),
                source_ff_id: Some("ff-hero-1".to_string()),
                created_by: Some("human".to_string()),
            },
        )
        .expect("upsert project material");
        assert_eq!(saved_proj.slug, "hero-spotlight-combo");

        let list_a = list_project_materials(&conn, "tenant-a", "proj-1", None).expect("list a");
        assert_eq!(list_a.len(), 1);
        let list_b = list_project_materials(&conn, "tenant-b", "proj-1", None).expect("list b");
        assert!(list_b.is_empty(), "cross-tenant isolation must hold");

        let saved_user = upsert_user_global_material(
            &mut conn,
            &UpsertUserGlobalMaterialInput {
                tenant_id: "tenant-a".to_string(),
                owner_user_id: "user-42".to_string(),
                slug: "custom-spark-icon".to_string(),
                title: "Custom Spark Icon".to_string(),
                plain_description: "Clean monoline spark icon".to_string(),
                prompt_term: "spark icon".to_string(),
                material_kind: MaterialKind::IconSvg,
                fx_channel: MaterialFxChannel::DataInteractive,
                allowed_contexts: vec!["icon".to_string(), "button".to_string()],
                payload: serde_json::json!({
                    "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path d=\"M12 2L14 10L22 12L14 14L12 22L10 14L2 12L10 10Z\" /></svg>"
                }),
                source_project_id: Some("proj-1".to_string()),
            },
        )
        .expect("upsert user global icon");
        assert_eq!(saved_user.material_kind, MaterialKind::IconSvg);
        let saved_svg = saved_user.payload["svg"].as_str().expect("svg string");
        assert!(
            saved_svg.starts_with("<svg"),
            "svg fragment must not be wrapped: {saved_svg}"
        );
        assert!(
            !saved_svg.contains("<html"),
            "svg fragment must not contain <html>: {saved_svg}"
        );
        assert!(
            !saved_svg.contains("<body"),
            "svg fragment must not contain <body>: {saved_svg}"
        );

        let user_list = list_user_global_materials(
            &conn,
            "tenant-a",
            Some("user-42"),
            Some(MaterialKind::IconSvg),
        )
        .expect("list user global");
        assert_eq!(user_list.len(), 1);

        assert!(
            delete_project_material(&mut conn, "tenant-a", "proj-1", "hero-spotlight-combo")
                .unwrap()
        );
        assert!(
            !delete_project_material(&mut conn, "tenant-a", "proj-1", "hero-spotlight-combo")
                .unwrap()
        );
        assert!(
            delete_user_global_material(&mut conn, "tenant-a", "user-42", "custom-spark-icon")
                .unwrap()
        );
    }

    #[test]
    fn blocks_mxss_script_and_foreign_object_in_icon_svg() {
        let dir = tempdir().expect("tempdir");
        let pool = open_test_pool(dir.path());
        let mut conn = pool.connection().expect("conn");

        let err = upsert_project_material(
            &mut conn,
            &UpsertProjectMaterialInput {
                tenant_id: "tenant-a".to_string(),
                project_id: "proj-1".to_string(),
                slug: "bad-svg".to_string(),
                title: "Bad SVG".to_string(),
                plain_description: "Attempts XSS".to_string(),
                prompt_term: "bad".to_string(),
                material_kind: MaterialKind::IconSvg,
                fx_channel: MaterialFxChannel::DataInteractive,
                allowed_contexts: vec!["icon".to_string()],
                payload: serde_json::json!({
                    "svg": "<svg viewBox=\"0 0 24 24\"><script>alert(1)</script></svg>"
                }),
                source_ff_id: None,
                created_by: None,
            },
        )
        .unwrap_err();
        assert_eq!(err.code(), "MXSS_PAYLOAD_BLOCKED");

        let err2 = sanitize_material_markup(
            "<svg viewBox=\"0 0 24 24\"><foreignObject><div onclick=\"evil()\">x</div></foreignObject></svg>",
            true,
        )
        .unwrap_err();
        assert_eq!(err2.code(), "MXSS_PAYLOAD_BLOCKED");
    }
}
