// @story cowok-mcp-jit-v35
//! SQLite-backed `McpWorkspaceBackend` shared cleanly by `harness-daemon` HTTP `/mcp` &
//! `/api/v1/mcp/rpc`, `bot_fleet.rs` ReAct loops, and CLI `cowok-design mcp serve`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bot_fleet::{
    ByokCredential, DecisionCascadeClient, DecisionMode, DecisionModelId, DecisionPolicy,
};
use chrono::Utc;
use domain::decision::{CascadeStage, DecisionCandidate, DecisionRouteInput};
use html_forge::export_bundler::{bundle_offline_html, OfflineHtmlInput, MAX_BUNDLE_BYTES};
use html_forge::{compute_sha256_hex, extract_fe_data_contract, render_fe_data_contract_ts};
use mcp_gateway::{
    default_tool_policies, McpWorkspaceBackend, PermissionTier, SelfHealingToolError,
};
use plugin_host::{discover_design_lessons, read_design_lesson_by_slug};
use rea_bridge::catalog::{ensure_awesome_re_catalog_schema_and_seed, query_awesome_re_catalog};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use spec_registry::SpecRegistry;
use uuid::Uuid;

use crate::vault::VaultStore;

fn is_valid_craft_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 64
        && !slug.starts_with('-')
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn read_jailed_recipe_markdown(
    craft_root: &Path,
    slug: &str,
) -> Result<Option<String>, SelfHealingToolError> {
    if !is_valid_craft_slug(slug) {
        return Err(self_err(
            "INVALID_SLUG",
            "Slug must be 1..=64 lowercase ASCII [a-z0-9_-] characters without leading '-'",
        ));
    }
    let recipes_dir = craft_root.join("references/landing-motion-recipes");
    let Ok(canonical_base) = recipes_dir.canonicalize() else {
        return Ok(None);
    };
    let recipe_path = recipes_dir.join(format!("{slug}.md"));
    let meta = match std::fs::symlink_metadata(&recipe_path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(self_err("IO_ERROR", &format!("Failed stating recipe: {e}"))),
    };
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err(self_err(
            "PATH_TRAVERSAL_DENIED",
            "Refusing symlink or non-file recipe target",
        ));
    }
    let canonical_path = recipe_path.canonicalize().map_err(|e| {
        self_err(
            "IO_ERROR",
            &format!("Failed canonicalizing recipe path: {e}"),
        )
    })?;
    if !canonical_path.starts_with(&canonical_base) {
        return Err(self_err(
            "PATH_TRAVERSAL_DENIED",
            "Recipe path escaped canonical recipes directory",
        ));
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    use std::io::Read as _;
    let mut file = opts
        .open(&canonical_path)
        .map_err(|e| self_err("IO_ERROR", &format!("Failed opening recipe file: {e}")))?;
    let mut body = String::new();
    file.read_to_string(&mut body)
        .map_err(|e| self_err("IO_ERROR", &format!("Failed reading recipe file: {e}")))?;
    Ok(Some(body))
}

pub fn deterministic_node_uuid(
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    portal_key: &str,
    screen_key: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(
        format!(
            "cowok-flow-node:v2:{tenant_id}:{project_id}:{session_id}:{portal_key}:{screen_key}"
        )
        .as_bytes(),
    );
    let digest = hasher.finalize();
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

pub fn legacy_deterministic_node_uuid(project_id: &str, screen_key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("cowok-flow-node:{project_id}:{screen_key}").as_bytes());
    let digest = hasher.finalize();
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

#[derive(Debug, Clone)]
struct ResolvedProjectRow {
    id: String,
    tenant_id: String,
    slug: String,
    name: String,
    product_brief: String,
    status: String,
}

pub struct SqliteMcpWorkspaceBackend {
    registry: Arc<SpecRegistry>,
    workspace_root: PathBuf,
    tenant_id: String,
    default_project: Option<String>,
    default_session_id: Option<String>,
    principal_role: String,
    is_human_session: bool,
    web_research_enabled: bool,
    agy_allow_web_search: bool,
}

fn resolve_mcp_portal_key(
    args: &Value,
    allow_all: bool,
) -> Result<Option<String>, SelfHealingToolError> {
    let Some(raw) = args
        .get("portalKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(None);
    };
    if allow_all && raw.eq_ignore_ascii_case("all") {
        return Ok(Some("all".to_string()));
    }
    flow_graph::models::validate_portal_key(raw)
        .map(Some)
        .map_err(|e| self_err("INVALID_PORTAL_KEY", &e.message))
}

impl SqliteMcpWorkspaceBackend {
    pub fn new(
        registry: Arc<SpecRegistry>,
        workspace_root: impl Into<PathBuf>,
        tenant_id: impl Into<String>,
        default_project: Option<String>,
        principal_role: impl Into<String>,
        is_human_session: bool,
    ) -> Self {
        let raw_role = principal_role.into();
        let trimmed_role = raw_role.trim();
        let principal_role = if trimmed_role.is_empty() {
            "viewer".to_string()
        } else {
            trimmed_role.to_string()
        };
        Self {
            registry,
            workspace_root: workspace_root.into(),
            tenant_id: tenant_id.into(),
            default_project,
            default_session_id: None,
            principal_role,
            is_human_session,
            web_research_enabled: true,
            agy_allow_web_search: false,
        }
    }

    pub fn with_web_research_policy(
        mut self,
        web_research_enabled: bool,
        agy_allow_web_search: bool,
    ) -> Self {
        self.web_research_enabled = web_research_enabled;
        self.agy_allow_web_search = agy_allow_web_search;
        self
    }

    pub fn with_session_id(mut self, session_id: Option<String>) -> Self {
        self.default_session_id = session_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        self
    }

    fn resolve_mcp_write_session_id(&self, args: &Value) -> String {
        args.get("sessionId")
            .or_else(|| args.get("session_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| self.default_session_id.clone())
            .unwrap_or_default()
    }

    fn resolve_mcp_read_session_id(
        &self,
        conn: &Connection,
        tenant_id: &str,
        project_id: &str,
        args: &Value,
    ) -> String {
        let raw_sid = self.resolve_mcp_write_session_id(args);
        if raw_sid.is_empty() {
            return String::new();
        }
        let has_scoped: bool = conn
            .query_row(
                "SELECT 1 FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 LIMIT 1",
                params![tenant_id, project_id, raw_sid],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if has_scoped {
            return raw_sid;
        }
        let has_unowned: bool = conn
            .query_row(
                "SELECT 1 FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = '' LIMIT 1",
                params![tenant_id, project_id],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if !has_unowned {
            return raw_sid;
        }
        let session_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM chat_sessions WHERE tenant_id = ?1 AND project_id = ?2",
                params![tenant_id, project_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let sid_exists: bool = conn
            .query_row(
                "SELECT 1 FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3 LIMIT 1",
                params![raw_sid, tenant_id, project_id],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if session_count <= 1 || !sid_exists {
            String::new()
        } else {
            raw_sid
        }
    }

    fn resolve_craft_root(&self) -> Option<PathBuf> {
        let mut candidates = vec![self.workspace_root.clone()];
        if let Ok(env_root) = std::env::var("COWOK_REPO_ROOT") {
            candidates.push(PathBuf::from(env_root));
        }
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd);
        }
        if let Some(root) = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(Path::parent)
        {
            candidates.push(root.to_path_buf());
        }
        for base in candidates {
            let alt = base.join("packages/design-craft");
            if alt.join("lessons").is_dir() {
                return Some(alt);
            }
            let flat = base.join("lessons");
            if flat.is_dir() {
                return Some(base);
            }
        }
        None
    }

    fn resolve_lessons_repo_root(&self) -> Option<PathBuf> {
        let craft_root = self.resolve_craft_root()?;
        if craft_root.ends_with("packages/design-craft") {
            return craft_root
                .parent()
                .and_then(Path::parent)
                .map(Path::to_path_buf);
        }
        Some(craft_root)
    }

    fn resolve_project(
        &self,
        conn: &Connection,
        explicit: Option<&str>,
    ) -> Result<ResolvedProjectRow, SelfHealingToolError> {
        let candidate = explicit
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "default-workbench" && *s != "cowok-design-cli")
            .or_else(|| {
                self.default_project.as_deref().map(str::trim).filter(|s| {
                    !s.is_empty() && *s != "default-workbench" && *s != "cowok-design-cli"
                })
            });

        if let Some(key) = candidate {
            let row: Option<ResolvedProjectRow> = conn
                .query_row(
                    "SELECT id, tenant_id, slug, name, product_brief, status
                     FROM projects
                     WHERE tenant_id = ?1 AND (id = ?2 OR slug = ?2) AND trash_deleted_at IS NULL
                     LIMIT 1",
                    params![self.tenant_id, key],
                    |r| {
                        Ok(ResolvedProjectRow {
                            id: r.get(0)?,
                            tenant_id: r.get(1)?,
                            slug: r.get(2)?,
                            name: r.get(3)?,
                            product_brief: r.get(4)?,
                            status: r.get(5)?,
                        })
                    },
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &format!("Failed resolving project: {e}")))?;
            if let Some(p) = row {
                return Ok(p);
            }
            return Err(self_err(
                "PROJECT_NOT_FOUND",
                &format!("No active project found matching '{key}' for caller tenant."),
            ));
        }

        let active: Option<ResolvedProjectRow> = conn
            .query_row(
                "SELECT id, tenant_id, slug, name, product_brief, status
                 FROM projects
                 WHERE tenant_id = ?1 AND trash_deleted_at IS NULL AND status = 'ACTIVE'
                 ORDER BY updated_at DESC
                 LIMIT 1",
                params![self.tenant_id],
                |r| {
                    Ok(ResolvedProjectRow {
                        id: r.get(0)?,
                        tenant_id: r.get(1)?,
                        slug: r.get(2)?,
                        name: r.get(3)?,
                        product_brief: r.get(4)?,
                        status: r.get(5)?,
                    })
                },
            )
            .optional()
            .map_err(|e| self_err("DB_ERROR", &format!("Failed resolving active project: {e}")))?;

        active.ok_or_else(|| {
            self_err(
                "NO_ACTIVE_PROJECT",
                "No ACTIVE project exists in the workspace yet. Create a project or pass explicit `project`.",
            )
        })
    }

    fn read_cached_idempotency(
        &self,
        conn: &Connection,
        tool_name: &str,
        key_opt: Option<&str>,
    ) -> Option<Value> {
        let key = key_opt.map(str::trim).filter(|s| !s.is_empty())?;
        let raw: Option<String> = match conn
            .query_row(
                "SELECT result_json FROM mcp_idempotency_records
                 WHERE tenant_id = ?1 AND idempotency_key = ?2 AND tool_name = ?3",
                params![self.tenant_id, key, tool_name],
                |r| r.get(0),
            )
            .optional()
        {
            Ok(v) => v,
            Err(e) => {
                eprintln!("[mcp_sqlite_backend] read_cached_idempotency failed ({tool_name}): {e}");
                None
            }
        };
        raw.and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .map(|mut v| {
                if let Some(obj) = v.as_object_mut() {
                    obj.insert("idempotentReplay".to_string(), json!(true));
                }
                v
            })
    }

    fn write_cached_idempotency(
        &self,
        tx: &rusqlite::Transaction<'_>,
        tool_name: &str,
        key_opt: Option<&str>,
        payload: &Value,
    ) {
        let Some(key) = key_opt.map(str::trim).filter(|s| !s.is_empty()) else {
            return;
        };
        match serde_json::to_string(payload) {
            Ok(json_str) => {
                if let Err(e) = tx.execute(
                    "INSERT OR REPLACE INTO mcp_idempotency_records
                        (tenant_id, idempotency_key, tool_name, result_json, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        self.tenant_id,
                        key,
                        tool_name,
                        json_str,
                        Utc::now().timestamp_millis()
                    ],
                ) {
                    eprintln!(
                        "[mcp_sqlite_backend] write_cached_idempotency failed ({tool_name}): {e}"
                    );
                }
            }
            Err(e) => {
                eprintln!(
                    "[mcp_sqlite_backend] serialize idempotency payload failed ({tool_name}): {e}"
                );
            }
        }
    }

    fn exec_discover(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let query = args
            .get("query")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let query_terms: Vec<String> = query
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .filter(|w| w.len() >= 2)
            .map(|w| w.to_string())
            .collect();
        let matches_query = |haystack: &str| -> bool {
            if query_terms.is_empty() {
                return true;
            }
            let h = haystack.to_ascii_lowercase();
            query_terms.iter().any(|t| h.contains(t.as_str()))
        };
        let category = args
            .get("category")
            .and_then(Value::as_str)
            .unwrap_or("all")
            .trim()
            .to_ascii_lowercase();
        let slug_req = args
            .get("slug")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());

        if let Some(slug) = slug_req {
            if !is_valid_craft_slug(slug) {
                return Err(self_err(
                    "INVALID_SLUG",
                    "Slug must be 1..=64 lowercase ASCII [a-z0-9_-] characters without leading '-'",
                ));
            }
            if let Some(repo_root) = self.resolve_lessons_repo_root() {
                if let Ok((meta, body)) = read_design_lesson_by_slug(&repo_root, slug) {
                    return Ok((
                        json!({
                            "kind": "lesson",
                            "slug": meta.slug,
                            "title": meta.title,
                            "content": body,
                        }),
                        format!("Read lesson {}", meta.slug),
                        Vec::new(),
                    ));
                }
            }
            if let Some(craft_root) = self.resolve_craft_root() {
                if let Some(body) = read_jailed_recipe_markdown(&craft_root, slug)? {
                    return Ok((
                        json!({
                            "kind": "recipe",
                            "slug": slug,
                            "content": body,
                        }),
                        format!("Read motion recipe {slug}"),
                        Vec::new(),
                    ));
                }
                let ref_path = craft_root.join("catalogs/reference-archetypes.json");
                if let Ok(raw) = std::fs::read_to_string(&ref_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                        let arr_opt = val
                            .as_array()
                            .or_else(|| val.get("archetypes").and_then(Value::as_array))
                            .or_else(|| val.get("items").and_then(Value::as_array));
                        if let Some(arr) = arr_opt {
                            if let Some(found) = arr.iter().find(|item| {
                                item.get("slug").and_then(Value::as_str) == Some(slug)
                                    || item.get("id").and_then(Value::as_str) == Some(slug)
                            }) {
                                return Ok((
                                    json!({
                                        "kind": "reference",
                                        "slug": slug,
                                        "archetype": found,
                                    }),
                                    format!("Read reference archetype {slug}"),
                                    Vec::new(),
                                ));
                            }
                        }
                        if let Some(sources) =
                            val.get("inspirationSources").and_then(Value::as_array)
                        {
                            if let Some(src_found) = sources.iter().find(|item| {
                                item.get("id").and_then(Value::as_str) == Some(slug)
                                    || item.get("slug").and_then(Value::as_str) == Some(slug)
                            }) {
                                return Ok((
                                    json!({
                                        "kind": "inspiration_source",
                                        "slug": slug,
                                        "source": src_found,
                                    }),
                                    format!("Read inspiration source {slug}"),
                                    Vec::new(),
                                ));
                            }
                        }
                    }
                }
                let craft_path = craft_root.join("catalogs/craft-recipes.json");
                if let Ok(raw) = std::fs::read_to_string(&craft_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                        let arr_opt = val
                            .get("items")
                            .and_then(Value::as_array)
                            .or_else(|| val.as_array());
                        if let Some(arr) = arr_opt {
                            if let Some(found) = arr.iter().find(|item| {
                                item.get("id").and_then(Value::as_str) == Some(slug)
                                    || item.get("slug").and_then(Value::as_str) == Some(slug)
                            }) {
                                return Ok((
                                    json!({
                                        "kind": "craft_recipe",
                                        "slug": slug,
                                        "recipe": found,
                                    }),
                                    format!("Read craft recipe {slug}"),
                                    Vec::new(),
                                ));
                            }
                        }
                    }
                }
            }
            if ensure_awesome_re_catalog_schema_and_seed(conn).is_ok() {
                if let Ok(Some((name, repo_url, cat, subcat, stars, license, desc, topics_json, arch))) = conn
                    .query_row(
                        "SELECT name, repo_url, category, subcategory, stars, license_spdx, description, topics_json, layout_archetype
                         FROM awesome_re_catalog WHERE slug = ?1 LIMIT 1",
                        params![slug],
                        |r| {
                            Ok((
                                r.get::<_, String>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, String>(3)?,
                                r.get::<_, i64>(4)?,
                                r.get::<_, String>(5)?,
                                r.get::<_, String>(6)?,
                                r.get::<_, String>(7)?,
                                r.get::<_, String>(8)?,
                            ))
                        },
                    )
                    .optional()
                {
                    let topics: Value = serde_json::from_str(&topics_json).unwrap_or_else(|_| json!([]));
                    return Ok((
                        json!({
                            "kind": "awesome-re",
                            "slug": slug,
                            "name": name,
                            "repoUrl": repo_url,
                            "category": cat,
                            "subcategory": subcat,
                            "stars": stars,
                            "licenseSpdx": license,
                            "description": desc,
                            "topics": topics,
                            "layoutArchetype": arch,
                        }),
                        format!("Read awesome-re app {slug}"),
                        Vec::new(),
                    ));
                }
            }
            return Err(self_err(
                "DISCOVER_SLUG_NOT_FOUND",
                &format!(
                    "No lesson, recipe, reference, or awesome-re entry matched slug '{slug}'."
                ),
            ));
        }

        let mut matches = Vec::new();
        if category == "all" || category == "tools" {
            let mut db_tools: HashMap<String, (String, bool, bool)> = HashMap::new();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT tool_name, permission_tier, enabled, mcp_callable FROM mcp_tool_policies WHERE tenant_id = ?1",
            ) {
                if let Ok(rows) = stmt.query_map(params![self.tenant_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)? != 0,
                        r.get::<_, i64>(3)? != 0,
                    ))
                }) {
                    for (name, tier, en, mc) in rows.flatten() {
                        db_tools.insert(name, (tier, en, mc));
                    }
                }
            }
            for p in default_tool_policies() {
                let (tier, en, mc) = db_tools.get(&p.tool_name).cloned().unwrap_or((
                    p.permission_tier.as_str().to_string(),
                    p.enabled,
                    p.mcp_callable,
                ));
                if tier == PermissionTier::HumanOnly.as_str() || !en || !mc {
                    continue;
                }
                if matches_query(&format!("{} {}", p.tool_name, p.description)) {
                    matches.push(json!({
                        "kind": "tool",
                        "name": p.tool_name,
                        "permissionTier": tier,
                        "deferLoading": mcp_gateway::tool_defer_loading(&p.tool_name),
                        "description": p.description,
                    }));
                }
            }
            for &(cli_name, cli_desc, cli_schema_hint) in super::bot_fleet::DESIGN_CRAFT_REACT_TOOLS
            {
                if matches_query(&format!("{cli_name} {cli_desc} {cli_schema_hint}")) {
                    matches.push(json!({
                        "kind": "cli_tool",
                        "name": cli_name,
                        "permissionTier": "READ_ONLY",
                        "deferLoading": true,
                        "description": cli_desc,
                        "inputSchemaHint": cli_schema_hint,
                    }));
                }
            }
        }

        if category == "all" || category == "lessons" {
            if let Some(repo_root) = self.resolve_lessons_repo_root() {
                for l in discover_design_lessons(&repo_root) {
                    if matches_query(&format!("{} {}", l.slug, l.title)) {
                        matches.push(json!({
                            "kind": "lesson",
                            "slug": l.slug,
                            "title": l.title,
                            "uri": format!("cowok://design-craft/lessons/{}", l.slug),
                        }));
                    }
                }
            }
        }
        if let Some(craft_root) = self.resolve_craft_root() {
            if category == "all" || category == "recipes" {
                let rec_dir = craft_root.join("references/landing-motion-recipes");
                if let Ok(entries) = std::fs::read_dir(&rec_dir) {
                    for ent in entries.flatten() {
                        let fname = ent.file_name().to_string_lossy().to_string();
                        if let Some(stem) = fname.strip_suffix(".md") {
                            let preview = std::fs::read_to_string(ent.path()).unwrap_or_default();
                            if matches_query(&format!("{stem} {preview}")) {
                                matches.push(json!({
                                    "kind": "recipe",
                                    "slug": stem,
                                    "path": format!("references/landing-motion-recipes/{fname}"),
                                }));
                            }
                        }
                    }
                }
                let craft_path = craft_root.join("catalogs/craft-recipes.json");
                if let Ok(raw) = std::fs::read_to_string(&craft_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                        let arr_opt = val
                            .get("items")
                            .and_then(Value::as_array)
                            .or_else(|| val.as_array());
                        if let Some(arr) = arr_opt {
                            for item in arr.iter().take(16) {
                                if matches_query(&item.to_string()) {
                                    let slug_val = item
                                        .get("id")
                                        .or_else(|| item.get("slug"))
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    let title_val = item
                                        .get("artPrinciple")
                                        .or_else(|| item.get("title"))
                                        .or_else(|| item.get("id"))
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    let summary_val = item
                                        .get("mechanism")
                                        .or_else(|| item.get("solvesCliche"))
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    matches.push(json!({
                                        "kind": "craft_recipe",
                                        "slug": slug_val,
                                        "family": item.get("family").cloned().unwrap_or(Value::Null),
                                        "medium": item.get("medium").cloned().unwrap_or(Value::Null),
                                        "title": title_val,
                                        "summary": summary_val,
                                    }));
                                }
                            }
                        }
                    }
                }
            }
            if category == "all" || category == "references" {
                let ref_path = craft_root.join("catalogs/reference-archetypes.json");
                if let Ok(raw) = std::fs::read_to_string(&ref_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                        let arr_opt = val
                            .as_array()
                            .or_else(|| val.get("archetypes").and_then(Value::as_array))
                            .or_else(|| val.get("items").and_then(Value::as_array));
                        if let Some(arr) = arr_opt {
                            for item in arr.iter().take(16) {
                                if matches_query(&item.to_string()) {
                                    let slug_val = item
                                        .get("slug")
                                        .or_else(|| item.get("id"))
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    let title_val = item
                                        .get("label")
                                        .or_else(|| item.get("name"))
                                        .or_else(|| item.get("title"))
                                        .or_else(|| item.get("id"))
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    let summary_val = item
                                        .get("summary")
                                        .or_else(|| item.get("description"))
                                        .or_else(|| {
                                            item.get("lightingAndAtmosphere")
                                                .and_then(|la| la.get("keyLight"))
                                        })
                                        .or_else(|| {
                                            item.get("kineticGrammar")
                                                .and_then(|kg| kg.get("environmentLayer"))
                                        })
                                        .or_else(|| {
                                            item.get("keep")
                                                .and_then(Value::as_array)
                                                .and_then(|a| a.first())
                                        })
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    matches.push(json!({
                                        "kind": "reference",
                                        "slug": slug_val,
                                        "title": title_val,
                                        "summary": summary_val,
                                    }));
                                }
                            }
                        }
                        if let Some(sources) =
                            val.get("inspirationSources").and_then(Value::as_array)
                        {
                            for src in sources.iter().take(12) {
                                if matches_query(&src.to_string()) {
                                    matches.push(json!({
                                        "kind": "inspiration_source",
                                        "slug": src.get("id").or_else(|| src.get("slug")).cloned().unwrap_or(Value::Null),
                                        "title": src.get("name").or_else(|| src.get("label")).cloned().unwrap_or(Value::Null),
                                        "url": src.get("url").cloned().unwrap_or(Value::Null),
                                        "summary": src.get("focus").or_else(|| src.get("useWhen")).cloned().unwrap_or(Value::Null),
                                    }));
                                }
                            }
                        }
                    }
                }
            }
            if category == "all"
                || category == "catalogs"
                || category == "recipes"
                || category == "references"
            {
                let skins_path = craft_root.join("catalogs/surface-skins-oklch.json");
                if let Ok(raw) = std::fs::read_to_string(&skins_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                        if let Some(skins) = val.get("skins").and_then(Value::as_array) {
                            for skin in skins.iter().take(12) {
                                if matches_query(&format!(
                                    "surface-skins-oklch {} {}",
                                    skin, "oklch skin tactile"
                                )) {
                                    matches.push(json!({
                                        "kind": "surface_skin",
                                        "catalogId": "surface-skins-oklch",
                                        "slug": skin.get("id").cloned().unwrap_or(Value::Null),
                                        "label": skin.get("defaultLabel").cloned().unwrap_or(Value::Null),
                                        "swatchOklch": skin.get("swatchOklch").cloned().unwrap_or(Value::Null),
                                    }));
                                }
                            }
                        }
                    }
                }
            }
            if category == "all" || category == "references" || category == "catalogs" {
                let ds_idx = super::design_systems::load_design_system_index();
                for entry in ds_idx.items.iter() {
                    let hay = format!(
                        "{} {} {} {} {}",
                        entry.slug,
                        entry.title,
                        entry.category,
                        entry.summary,
                        entry.vibe_tags.join(" ")
                    );
                    if matches_query(&hay) {
                        matches.push(json!({
                            "kind": "design_system",
                            "catalogId": "design-systems",
                            "slug": entry.slug,
                            "title": entry.title,
                            "category": entry.category,
                            "summary": entry.summary,
                        }));
                        if matches
                            .iter()
                            .filter(|m| {
                                m.get("kind").and_then(Value::as_str) == Some("design_system")
                            })
                            .count()
                            >= 10
                        {
                            break;
                        }
                    }
                }
            }
        }

        if category == "all" || category == "awesome-re" || category == "awesome_re" {
            let re_limit = if category == "all" { 5 } else { 10 };
            let mut re_items = query_awesome_re_catalog(conn, &query, re_limit)
                .map(|r| r.items)
                .unwrap_or_default();
            if re_items.is_empty() && !query_terms.is_empty() {
                for term in &query_terms {
                    if let Ok(r) = query_awesome_re_catalog(conn, term, re_limit) {
                        for item in r.items {
                            if !re_items.iter().any(|existing| existing.slug == item.slug) {
                                re_items.push(item);
                            }
                        }
                    }
                    if re_items.len() >= re_limit {
                        break;
                    }
                }
            }
            if re_items.is_empty() && query.trim().is_empty() {
                if let Ok(r) = query_awesome_re_catalog(conn, "", re_limit) {
                    re_items = r.items;
                }
            }
            for item in re_items.into_iter().take(re_limit) {
                matches.push(json!({
                    "kind": "awesome-re",
                    "slug": item.slug,
                    "name": item.name,
                    "category": item.category,
                    "subcategory": item.subcategory,
                    "layoutArchetype": item.layout_archetype,
                    "stars": item.stars,
                    "licenseSpdx": item.license_spdx,
                    "repoUrl": item.repo_url,
                    "description": item.description,
                }));
            }
        }

        Ok((
            json!({
                "category": category,
                "query": query,
                "totalMatches": matches.len(),
                "matches": matches,
            }),
            format!("cowok_discover matched {} item(s)", matches.len()),
            Vec::new(),
        ))
    }

    fn exec_project_context(
        &self,
        conn: &Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
        let include_specs = args
            .get("includeSpecs")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let target_session_id =
            self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
        let nodes_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM flow_nodes fn
                 INNER JOIN flow_graphs fg ON fg.id = fn.graph_id
                 WHERE fn.project_id = ?1 AND fn.tenant_id = ?2
                   AND (fg.session_id = ?3 OR fg.session_id = '')",
                params![proj.id, proj.tenant_id, target_session_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let screens_count: i64 = conn
            .query_row(
                "SELECT COUNT(DISTINCT screen_id) FROM screen_artifact_patches
                 WHERE project_id = ?1 AND tenant_id = ?2
                   AND (session_id = ?3 OR session_id IS NULL)",
                params![proj.id, proj.tenant_id, target_session_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let ux_patterns: Option<(String, String, i64, Option<i64>)> = conn
            .query_row(
                "SELECT patterns_json, selected_navigation, revision, locked_at
                 FROM project_ux_patterns WHERE tenant_id = ?1 AND project_id = ?2",
                params![proj.tenant_id, proj.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| {
                self_err(
                    "DB_ERROR",
                    &format!("Failed reading project_ux_patterns: {e}"),
                )
            })?;

        let mut stored_brief: Option<String> = None;
        let mut stored_brand: Option<String> = None;
        if let Ok(mut stmt) = conn.prepare(
            "SELECT spec_key, content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2
               AND spec_key IN ('01_PRODUCT_BRIEF', '02_BRAND_IDENTITY')",
        ) {
            if let Ok(rows) = stmt.query_map(params![proj.tenant_id, proj.id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (k, md) in rows.flatten() {
                    let trimmed = md.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if k == "01_PRODUCT_BRIEF"
                        || k == "PROJECT_CONTEXT"
                        || k == "PROJECT_CONTEXT.md"
                    {
                        stored_brief = Some(trimmed.chars().take(3600).collect());
                    } else if k == "02_BRAND_IDENTITY"
                        || k == "BRAND_IDENTITY"
                        || k == "BRAND_IDENTITY.md"
                    {
                        stored_brand = Some(trimmed.chars().take(1200).collect());
                    }
                }
            }
        }
        let resolved_brief = stored_brief.unwrap_or_else(|| proj.product_brief.clone());

        let mut specs_summary = Vec::new();
        if include_specs {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT spec_key, status, version FROM project_specs WHERE project_id = ?1 ORDER BY spec_key ASC",
            ) {
                if let Ok(rows) = stmt.query_map(params![proj.id], |r| {
                    Ok(json!({
                        "specKey": r.get::<_, String>(0)?,
                        "status": r.get::<_, String>(1)?,
                        "version": r.get::<_, i64>(2)?,
                    }))
                }) {
                    specs_summary = rows.flatten().collect();
                }
            }
        }

        let payload = json!({
            "projectId": proj.id,
            "resolvedProject": {
                "id": proj.id,
                "slug": proj.slug,
                "name": proj.name,
                "status": proj.status,
                "productBrief": resolved_brief,
                "brandIdentityExcerpt": stored_brand,
            },
            "nodeCount": nodes_count,
            "screenCount": screens_count,
            "uxPatternsLocked": ux_patterns.as_ref().is_some_and(|u| u.3.is_some()),
            "selectedNavigation": ux_patterns.as_ref().map(|u| u.1.clone()).unwrap_or_default(),
            "specs": specs_summary,
        });
        Ok((
            payload,
            format!(
                "cowok_project_context {} ({} nodes)",
                proj.slug, nodes_count
            ),
            Vec::new(),
        ))
    }

    fn exec_userflow_graph(
        &self,
        conn: &mut Connection,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let action = args
            .get("action")
            .and_then(Value::as_str)
            .unwrap_or("get")
            .trim()
            .to_ascii_lowercase();
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;

        if action == "upsert" {
            let eff_key = args
                .get("idempotencyKey")
                .and_then(Value::as_str)
                .or(idempotency_key);
            if let Some(cached) =
                self.read_cached_idempotency(conn, "cowok_userflow_graph", eff_key)
            {
                return Ok((
                    cached,
                    "cowok_userflow_graph replay".to_string(),
                    Vec::new(),
                ));
            }
            let replace_existing = args
                .get("replaceExisting")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let raw_portal_key = args
                .get("portalKey")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("default");
            let portal_key = flow_graph::models::validate_portal_key(raw_portal_key)
                .map_err(|e| self_err("INVALID_PORTAL_KEY", &e.message))?;
            let portal_title = args
                .get("portalTitle")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let target_session_id = self.resolve_mcp_write_session_id(args);
            let now = Utc::now().timestamp_millis();
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;

            let existing_graph: Option<String> = tx
                .query_row(
                    "SELECT id FROM flow_graphs WHERE project_id = ?1 AND tenant_id = ?2 AND session_id = ?3 AND portal_key = ?4 LIMIT 1",
                    params![proj.id, proj.tenant_id, target_session_id, portal_key],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &format!("Failed checking flow_graphs: {e}")))?;
            let graph_existed = existing_graph.is_some();
            let graph_id: String = match existing_graph {
                Some(gid) => {
                    if let Some(title) = portal_title {
                        tx.execute(
                            "UPDATE flow_graphs SET title = ?1, updated_at = ?2 WHERE id = ?3",
                            params![title, now, gid],
                        )
                        .map_err(|e| {
                            self_err(
                                "DB_ERROR",
                                &format!("Failed updating flow_graph title: {e}"),
                            )
                        })?;
                    }
                    gid
                }
                None => {
                    let gid = Uuid::new_v4().to_string();
                    let title = portal_title.unwrap_or_else(|| {
                        if portal_key == "default" {
                            "Main Userflow"
                        } else {
                            portal_key.as_str()
                        }
                    });
                    tx.execute(
                        "INSERT INTO flow_graphs (id, tenant_id, project_id, session_id, portal_key, title, version, layout_version, revision, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1, 1, ?7)",
                        params![gid, proj.tenant_id, proj.id, target_session_id, portal_key, title, now],
                    )
                    .map_err(|e| self_err("DB_ERROR", &format!("Failed creating flow_graph: {e}")))?;
                    gid
                }
            };

            if replace_existing {
                tx.execute(
                    "DELETE FROM flow_edges
                     WHERE tenant_id = ?1 AND project_id = ?2
                       AND (source_node_id IN (SELECT id FROM flow_nodes WHERE graph_id = ?3 AND tenant_id = ?1 AND project_id = ?2)
                            OR target_node_id IN (SELECT id FROM flow_nodes WHERE graph_id = ?3 AND tenant_id = ?1 AND project_id = ?2))",
                    params![proj.tenant_id, proj.id, graph_id],
                )
                .map_err(|e| self_err("DB_ERROR", &format!("Failed clearing flow_edges: {e}")))?;
                tx.execute(
                    "DELETE FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
                    params![proj.tenant_id, proj.id, graph_id],
                )
                .map_err(|e| self_err("DB_ERROR", &format!("Failed clearing flow_nodes: {e}")))?;
            }

            let mut upserted_nodes = 0usize;
            let mut key_to_id: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            if !replace_existing {
                if let Ok(mut existing_stmt) = tx.prepare(
                    "SELECT id, screen_key FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
                ) {
                    if let Ok(rows) =
                        existing_stmt.query_map(params![proj.tenant_id, proj.id, graph_id], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                        })
                    {
                        for (eid, eskey) in rows.flatten() {
                            key_to_id.insert(eskey, eid.clone());
                            key_to_id.insert(eid.clone(), eid);
                        }
                    }
                }
            }
            let mut explicit_coord_ids: std::collections::HashSet<String> =
                std::collections::HashSet::new();
            if let Some(nodes_arr) = args.get("nodes").and_then(Value::as_array) {
                for (idx, n) in nodes_arr.iter().enumerate() {
                    let raw_id_alias = n
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let raw_node_id_alias = n
                        .get("nodeId")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let explicit_uuid = raw_id_alias
                        .as_deref()
                        .filter(|s| Uuid::parse_str(s).is_ok())
                        .map(str::to_string);
                    let skey = n
                        .get("screenKey")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .or_else(|| raw_node_id_alias.clone())
                        .or_else(|| {
                            raw_id_alias
                                .as_deref()
                                .filter(|s| Uuid::parse_str(s).is_err())
                                .map(str::to_string)
                        })
                        .unwrap_or_else(|| format!("screen-{}", idx + 1));
                    let existing_uuid: Option<String> = tx
                        .query_row(
                            "SELECT id FROM flow_nodes
                             WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3 AND screen_key = ?4
                             LIMIT 1",
                            params![proj.tenant_id, proj.id, graph_id, skey],
                            |r| r.get(0),
                        )
                        .optional()
                        .map_err(|e| {
                            self_err("DB_ERROR", &format!("Failed checking flow_nodes: {e}"))
                        })?
                        .filter(|s: &String| Uuid::parse_str(s).is_ok());
                    let nid = explicit_uuid.or(existing_uuid).unwrap_or_else(|| {
                        deterministic_node_uuid(
                            &proj.tenant_id,
                            &proj.id,
                            &target_session_id,
                            &portal_key,
                            &skey,
                        )
                    });
                    if let Some((owner_tenant, owner_project, owner_graph)) = tx
                        .query_row(
                            "SELECT tenant_id, project_id, graph_id FROM flow_nodes WHERE id = ?1 LIMIT 1",
                            params![nid],
                            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
                        )
                        .optional()
                        .map_err(|e| self_err("DB_ERROR", &format!("Failed checking node ownership: {e}")))?
                    {
                        if owner_tenant != proj.tenant_id || owner_project != proj.id || owner_graph != graph_id {
                            return Err(self_err(
                                "OWNERSHIP_OR_PORTAL_CONFLICT",
                                &format!("Node id '{nid}' already belongs to another tenant, project, or portal graph."),
                            ));
                        }
                    }
                    let title = n.get("title").and_then(Value::as_str).unwrap_or("Screen");
                    let raw_ntype = n
                        .get("nodeType")
                        .or_else(|| n.get("kind"))
                        .and_then(Value::as_str)
                        .unwrap_or("screen")
                        .trim()
                        .to_ascii_lowercase();
                    let ntype = match raw_ntype.as_str() {
                        "modal" | "popup" | "drawer" | "dialog" | "overlay" | "sheet" => "modal",
                        "condition" | "branch" | "decision" | "gate" => "condition",
                        "action" | "cta" | "trigger" => "action",
                        _ => "screen",
                    };
                    let route = n.get("routePath").and_then(Value::as_str).unwrap_or("/");
                    let portal_id: String = n
                        .get("featureGroup")
                        .or_else(|| n.get("portalId"))
                        .or_else(|| n.get("module"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("default")
                        .chars()
                        .take(64)
                        .collect();
                    let opt_px = n.get("posX").and_then(Value::as_f64);
                    let opt_py = n.get("posY").and_then(Value::as_f64);
                    if opt_px.is_some() && opt_py.is_some() {
                        explicit_coord_ids.insert(nid.clone());
                    }
                    let raw_px = opt_px.unwrap_or((idx as f64) * 320.0);
                    let raw_py = opt_py.unwrap_or(80.0);
                    let px = flow_graph::cycle_detection::normalize_coord(raw_px, "posX")
                        .map_err(|e| self_err("INVALID_COORD", &e.message))?;
                    let py = flow_graph::cycle_detection::normalize_coord(raw_py, "posY")
                        .map_err(|e| self_err("INVALID_COORD", &e.message))?;
                    tx.execute(
                        "INSERT INTO flow_nodes
                            (id, graph_id, tenant_id, project_id, portal_id, screen_key, title, node_type, route_path, pos_x, pos_y, version, revision, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, 1, ?12, ?12)
                         ON CONFLICT(id) DO UPDATE SET
                            portal_id = excluded.portal_id,
                            screen_key = excluded.screen_key,
                            title = excluded.title,
                            node_type = excluded.node_type,
                            route_path = excluded.route_path,
                            pos_x = excluded.pos_x,
                            pos_y = excluded.pos_y,
                            version = flow_nodes.version + 1,
                            revision = flow_nodes.revision + 1,
                            updated_at = excluded.updated_at
                         WHERE flow_nodes.tenant_id = excluded.tenant_id
                           AND flow_nodes.project_id = excluded.project_id
                           AND flow_nodes.graph_id = excluded.graph_id",
                        params![
                            nid,
                            graph_id,
                            proj.tenant_id,
                            proj.id,
                            portal_id,
                            skey,
                            title,
                            ntype,
                            route,
                            px,
                            py,
                            now
                        ],
                    )
                    .map_err(|e| self_err("DB_ERROR", &format!("upsert flow_node: {e}")))?;
                    key_to_id.insert(skey, nid.clone());
                    if let Some(alias) = raw_id_alias {
                        key_to_id.insert(alias, nid.clone());
                    }
                    if let Some(alias) = raw_node_id_alias {
                        key_to_id.insert(alias, nid.clone());
                    }
                    key_to_id.insert(nid.clone(), nid);
                    upserted_nodes += 1;
                }
            }
            let mut non_loop_adj: std::collections::HashMap<String, Vec<String>> =
                std::collections::HashMap::new();
            if let Ok(mut edge_stmt) = tx.prepare(
                "SELECT source_node_id, target_node_id FROM flow_edges WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3 AND flow_type != 'loopback'",
            ) {
                if let Ok(rows) = edge_stmt.query_map(params![proj.tenant_id, proj.id, graph_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                }) {
                    for (esrc, edst) in rows.flatten() {
                        non_loop_adj.entry(esrc).or_default().push(edst);
                    }
                }
            }
            let mut upserted_edges = 0usize;
            if let Some(edges_arr) = args.get("edges").and_then(Value::as_array) {
                for e in edges_arr {
                    let Some(src_raw) = e
                        .get("sourceNodeId")
                        .or_else(|| e.get("source"))
                        .or_else(|| e.get("from"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    else {
                        return Err(self_err(
                            "INVALID_EDGE",
                            "Each edge must specify a non-empty `source` (or `sourceNodeId`/`from`).",
                        ));
                    };
                    let Some(dst_raw) = e
                        .get("targetNodeId")
                        .or_else(|| e.get("target"))
                        .or_else(|| e.get("to"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    else {
                        return Err(self_err(
                            "INVALID_EDGE",
                            "Each edge must specify a non-empty `target` (or `targetNodeId`/`to`).",
                        ));
                    };
                    let Some(src) = key_to_id.get(src_raw).map(String::as_str) else {
                        return Err(self_err(
                            "UNKNOWN_EDGE_NODE",
                            &format!("Edge source '{src_raw}' does not match any upserted or existing flow node screenKey/id."),
                        ));
                    };
                    let Some(dst) = key_to_id.get(dst_raw).map(String::as_str) else {
                        return Err(self_err(
                            "UNKNOWN_EDGE_NODE",
                            &format!("Edge target '{dst_raw}' does not match any upserted or existing flow node screenKey/id."),
                        ));
                    };
                    let eid = Uuid::new_v4().to_string();
                    let raw_trig = e
                        .get("triggerEvent")
                        .and_then(Value::as_str)
                        .unwrap_or("onClick")
                        .trim();
                    let raw_trig_low = raw_trig.to_ascii_lowercase();
                    let trig = if raw_trig_low == "onsubmit"
                        || raw_trig_low.starts_with("onsubmit")
                        || raw_trig_low.contains("submit")
                    {
                        "onSubmit"
                    } else if raw_trig_low == "onnavigate"
                        || raw_trig_low.starts_with("onnavigate")
                        || raw_trig_low.contains("navigate")
                    {
                        "onNavigate"
                    } else if raw_trig_low == "ontimeout"
                        || raw_trig_low.starts_with("ontimeout")
                        || raw_trig_low.contains("timeout")
                    {
                        "onTimeout"
                    } else if raw_trig_low == "onclick"
                        || raw_trig_low.starts_with("onclick")
                        || raw_trig_low.contains("click")
                    {
                        "onClick"
                    } else {
                        "custom"
                    };
                    let raw_ftype = e
                        .get("flowType")
                        .and_then(Value::as_str)
                        .unwrap_or("main")
                        .trim()
                        .to_ascii_lowercase();
                    let mut ftype = match raw_ftype.as_str() {
                        "if_else" | "branch" | "conditional" => "if_else",
                        "if_not" | "error" | "fallback" => "if_not",
                        "loopback" | "retry" | "back" => "loopback",
                        _ => "main",
                    };
                    // Navigation back-edges that close a UX loop must be classified as `loopback` so
                    // non-loopback `flow_edges` remain strictly acyclic for `flow_graph::deploy_draft`.
                    if ftype != "loopback" {
                        if edge_would_create_cycle(&non_loop_adj, src, dst) {
                            ftype = "loopback";
                        } else {
                            non_loop_adj
                                .entry(src.to_string())
                                .or_default()
                                .push(dst.to_string());
                        }
                    }
                    let guard_cond = e
                        .get("guardCondition")
                        .or_else(|| e.get("label"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .or_else(|| {
                            if raw_trig.len() > trig.len() && raw_trig.contains(':') {
                                Some(
                                    raw_trig
                                        .split_once(':')
                                        .map(|(_, rhs)| rhs.trim())
                                        .unwrap_or(raw_trig)
                                        .to_string(),
                                )
                            } else {
                                None
                            }
                        });
                    tx.execute(
                        "INSERT INTO flow_edges
                            (id, graph_id, tenant_id, project_id, source_node_id, target_node_id, flow_type, trigger_event, guard_condition, version, revision, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, 1, ?10, ?10)
                         ON CONFLICT(project_id, source_node_id, target_node_id, trigger_event) DO UPDATE SET
                            graph_id = excluded.graph_id,
                            flow_type = excluded.flow_type,
                            guard_condition = excluded.guard_condition,
                            version = flow_edges.version + 1,
                            revision = flow_edges.revision + 1,
                            updated_at = excluded.updated_at
                         WHERE flow_edges.tenant_id = excluded.tenant_id
                           AND flow_edges.project_id = excluded.project_id",
                        params![eid, graph_id, proj.tenant_id, proj.id, src, dst, ftype, trig, guard_cond, now],
                    )
                    .map_err(|err| self_err("DB_ERROR", &format!("upsert flow_edge ({src_raw} -> {dst_raw}): {err}")))?;
                    upserted_edges += 1;
                }
            }

            // Apply 2-Level Compound Sugiyama + Satellite Modals layout when positions were
            // defaulted or flattened into a single row across feature groups.
            {
                let mut layout_nodes = Vec::new();
                if let Ok(mut stmt_ln) = tx.prepare(
                    "SELECT id, screen_key, portal_id, node_type, pos_x, pos_y
                     FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3 ORDER BY rowid ASC",
                ) {
                    if let Ok(rows) = stmt_ln.query_map(params![proj.tenant_id, proj.id, graph_id], |r| {
                        let nid: String = r.get(0)?;
                        Ok(super::dag_compound_layout::LayoutNodeInput {
                            has_explicit_coords: explicit_coord_ids.contains(&nid),
                            id: nid,
                            screen_key: r.get(1)?,
                            portal_id: r.get(2)?,
                            node_type: r.get(3)?,
                            pos_x: r.get(4)?,
                            pos_y: r.get(5)?,
                        })
                    }) {
                        layout_nodes.extend(rows.flatten());
                    }
                }
                if super::dag_compound_layout::should_apply_compound_layout(&layout_nodes) {
                    let mut layout_edges = Vec::new();
                    if let Ok(mut stmt_le) = tx.prepare(
                        "SELECT source_node_id, target_node_id, flow_type
                         FROM flow_edges WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
                    ) {
                        if let Ok(rows) = stmt_le.query_map(params![proj.tenant_id, proj.id, graph_id], |r| {
                            Ok(super::dag_compound_layout::LayoutEdgeInput {
                                source_id: r.get(0)?,
                                target_id: r.get(1)?,
                                flow_type: r.get(2)?,
                            })
                        }) {
                            layout_edges.extend(rows.flatten());
                        }
                    }
                    let coords = super::dag_compound_layout::compute_compound_sugiyama_positions(
                        &layout_nodes,
                        &layout_edges,
                    );
                    for (nid, (nx, ny)) in coords {
                        tx.execute(
                            "UPDATE flow_nodes SET pos_x = ?1, pos_y = ?2 WHERE id = ?3 AND tenant_id = ?4 AND project_id = ?5 AND graph_id = ?6",
                            params![nx, ny, nid, proj.tenant_id, proj.id, graph_id],
                        )
                        .map_err(|e| self_err("DB_ERROR", &format!("Failed updating compound layout coords: {e}")))?;
                    }
                }
            }
            if graph_existed {
                tx.execute(
                    "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3 AND project_id = ?4",
                    params![now, graph_id, proj.tenant_id, proj.id],
                )
                .map_err(|e| self_err("DB_ERROR", &format!("Failed bumping flow_graphs version: {e}")))?;
            }

            let receipt = json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "graphId": graph_id,
                "portalKey": portal_key,
                "upsertedNodes": upserted_nodes,
                "upsertedEdges": upserted_edges,
                "idempotentReplay": false,
            });
            self.write_cached_idempotency(&tx, "cowok_userflow_graph", eff_key, &receipt);
            tx.commit()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let evt = json!({
                "kind": "dag-updated",
                "type": "DAG_SYNC",
                "projectId": proj.id,
                "upsertedNodes": upserted_nodes,
                "upsertedEdges": upserted_edges,
            });
            return Ok((
                receipt,
                format!("Upserted {upserted_nodes} DAG nodes and {upserted_edges} edges"),
                vec![evt],
            ));
        }

        // `get` or `validate_closure`
        let target_session_id =
            self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
        let req_portal_key = resolve_mcp_portal_key(args, true)?;
        let effective_portal_key: Option<String> = match req_portal_key.as_deref() {
            Some("all") => Some("all".to_string()),
            Some(pk) if pk != "default" => Some(pk.to_string()),
            other => {
                let mut stmt_p = conn
                    .prepare(
                        "SELECT fg.portal_key, fg.title, fg.id, COUNT(fn.id) AS node_count
                         FROM flow_graphs fg
                         LEFT JOIN flow_nodes fn ON fn.graph_id = fg.id AND fn.tenant_id = fg.tenant_id AND fn.project_id = fg.project_id
                         WHERE fg.tenant_id = ?1 AND fg.project_id = ?2 AND fg.session_id = ?3
                         GROUP BY fg.id
                         ORDER BY CASE WHEN fg.portal_key = 'default' THEN 0 ELSE 1 END, fg.updated_at ASC, fg.id ASC",
                    )
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
                let p_rows = stmt_p
                    .query_map(params![proj.tenant_id, proj.id, target_session_id], |r| {
                        Ok(flow_graph::FlowPortalSummaryDto {
                            portal_key: r.get(0)?,
                            title: r.get(1)?,
                            graph_id: r.get(2)?,
                            node_count: r.get(3)?,
                        })
                    })
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
                let mut available_portals = Vec::new();
                for row in p_rows {
                    available_portals.push(row.map_err(|e| self_err("DB_ERROR", &e.to_string()))?);
                }
                let resolved = flow_graph::resolve_effective_portal_key(other, &available_portals)
                    .map_err(|e| self_err("INVALID_PORTAL_KEY", &e.message))?;
                Some(resolved)
            }
        };
        let scoped_graph_id: Option<String> = match effective_portal_key.as_deref() {
            Some(pk) if pk != "all" => conn
                .query_row(
                    "SELECT id FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 AND portal_key = ?4 LIMIT 1",
                    params![proj.tenant_id, proj.id, target_session_id, pk],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?,
            _ => None,
        };
        let mut nodes = Vec::new();
        if effective_portal_key
            .as_deref()
            .is_some_and(|pk| pk != "all")
            && scoped_graph_id.is_none()
        {
            // Requested portal does not exist yet -> return empty graph rather than leaking another portal.
        } else if let Some(ref gid) = scoped_graph_id {
            let mut stmt_n = conn
                .prepare(
                    "SELECT id, screen_key, title, node_type, route_path, pos_x, pos_y, portal_id
                     FROM flow_nodes WHERE project_id = ?1 AND tenant_id = ?2 AND graph_id = ?3 ORDER BY created_at ASC",
                )
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let n_rows = stmt_n
                .query_map(params![proj.id, proj.tenant_id, gid], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, f64>(5)?,
                        r.get::<_, f64>(6)?,
                        r.get::<_, String>(7)
                            .unwrap_or_else(|_| "default".to_string()),
                    ))
                })
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            for row in n_rows.flatten() {
                nodes.push(row);
            }
        } else {
            let mut stmt_n = conn
                .prepare(
                    "SELECT fn.id, fn.screen_key, fn.title, fn.node_type, fn.route_path, fn.pos_x, fn.pos_y, fn.portal_id
                     FROM flow_nodes fn
                     JOIN flow_graphs fg ON fg.id = fn.graph_id
                     WHERE fn.project_id = ?1 AND fn.tenant_id = ?2 AND fg.session_id = ?3
                     ORDER BY fn.created_at ASC",
                )
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let n_rows = stmt_n
                .query_map(params![proj.id, proj.tenant_id, target_session_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, f64>(5)?,
                        r.get::<_, f64>(6)?,
                        r.get::<_, String>(7)
                            .unwrap_or_else(|_| "default".to_string()),
                    ))
                })
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            for row in n_rows.flatten() {
                nodes.push(row);
            }
        }

        let mut edges = Vec::new();
        let mut out_sources = HashSet::new();
        let mut connected_nodes = HashSet::new();
        if effective_portal_key.as_ref().is_some_and(|pk| pk != "all") && scoped_graph_id.is_none()
        {
            // Requested portal absent -> empty edges
        } else if let Some(ref gid) = scoped_graph_id {
            let mut stmt_e = conn
                .prepare(
                    "SELECT source_node_id, target_node_id, flow_type, trigger_event
                     FROM flow_edges WHERE project_id = ?1 AND tenant_id = ?2 AND graph_id = ?3",
                )
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let e_rows = stmt_e
                .query_map(params![proj.id, proj.tenant_id, gid], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            for (src, dst, ftype, trig) in e_rows.flatten() {
                out_sources.insert(src.clone());
                connected_nodes.insert(src.clone());
                connected_nodes.insert(dst.clone());
                edges.push(json!({
                    "sourceNodeId": src,
                    "targetNodeId": dst,
                    "flowType": ftype,
                    "triggerEvent": trig,
                }));
            }
        } else {
            let mut stmt_e = conn
                .prepare(
                    "SELECT fe.source_node_id, fe.target_node_id, fe.flow_type, fe.trigger_event
                     FROM flow_edges fe
                     JOIN flow_graphs fg ON fg.id = fe.graph_id
                     WHERE fe.project_id = ?1 AND fe.tenant_id = ?2 AND fg.session_id = ?3",
                )
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let e_rows = stmt_e
                .query_map(params![proj.id, proj.tenant_id, target_session_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            for (src, dst, ftype, trig) in e_rows.flatten() {
                out_sources.insert(src.clone());
                connected_nodes.insert(src.clone());
                connected_nodes.insert(dst.clone());
                edges.push(json!({
                    "sourceNodeId": src,
                    "targetNodeId": dst,
                    "flowType": ftype,
                    "triggerEvent": trig,
                }));
            }
        }

        let popup_nodes: Vec<String> = nodes
            .iter()
            .filter(|n| matches!(n.3.as_str(), "modal" | "popup" | "drawer" | "dialog"))
            .map(|n| n.0.clone())
            .collect();
        let terminal_leaves: Vec<String> = nodes
            .iter()
            .filter(|n| !out_sources.contains(&n.0))
            .map(|n| n.0.clone())
            .collect();
        let isolated_nodes: Vec<String> = if nodes.len() > 1 {
            nodes
                .iter()
                .filter(|n| !connected_nodes.contains(&n.0))
                .map(|n| n.0.clone())
                .collect()
        } else {
            Vec::new()
        };

        let node_dtos: Vec<Value> = nodes
            .into_iter()
            .map(|(id, skey, title, ntype, route, pos_x, pos_y, portal_id)| {
                json!({
                    "id": id,
                    "screenKey": skey,
                    "title": title,
                    "nodeType": ntype,
                    "routePath": route,
                    "posX": pos_x,
                    "posY": pos_y,
                    "portalId": portal_id,
                    "featureGroup": portal_id,
                })
            })
            .collect();

        let closure_valid = !node_dtos.is_empty()
            && (node_dtos.len() == 1 || (!edges.is_empty() && isolated_nodes.is_empty()));
        let payload = json!({
            "resolvedProject": { "id": proj.id, "slug": proj.slug },
            "portalKey": effective_portal_key.as_deref().unwrap_or("all"),
            "nodes": node_dtos,
            "edges": edges,
            "popupNodeIds": popup_nodes,
            "terminalLeafNodeIds": terminal_leaves,
            "isolatedNodeIds": isolated_nodes,
            "closureValid": closure_valid,
        });
        Ok((
            payload,
            format!(
                "Userflow DAG {} ({} nodes, {} edges)",
                proj.slug,
                node_dtos.len(),
                edges.len()
            ),
            Vec::new(),
        ))
    }

    fn exec_screen_studio(
        &self,
        conn: &mut Connection,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let action = args
            .get("action")
            .and_then(Value::as_str)
            .unwrap_or("list")
            .trim()
            .to_ascii_lowercase();
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;

        if action == "batch_upsert_screens" {
            let eff_key = args
                .get("idempotencyKey")
                .and_then(Value::as_str)
                .or(idempotency_key);
            if let Some(cached) = self.read_cached_idempotency(conn, "cowok_screen_studio", eff_key)
            {
                return Ok((
                    cached,
                    "cowok_screen_studio batch replay".to_string(),
                    Vec::new(),
                ));
            }
            let Some(items) = args.get("screens").and_then(Value::as_array) else {
                return Err(self_err(
                    "MISSING_SCREENS",
                    "batch_upsert_screens requires a non-empty `screens` array.",
                ));
            };
            if items.is_empty() || items.len() > 16 {
                return Err(self_err(
                    "INVALID_BATCH_SIZE",
                    "batch_upsert_screens accepts between 1 and 16 screens per call.",
                ));
            }
            let req_portal_key = resolve_mcp_portal_key(args, false)?;
            let now = Utc::now().timestamp_millis();
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;
            let target_session_id = self.resolve_mcp_write_session_id(args);
            let mut saved_dtos = Vec::with_capacity(items.len());
            let mut events = Vec::with_capacity(items.len());
            let mut audit_inputs: Vec<(String, String)> = Vec::with_capacity(items.len());
            for item in items {
                let node_id = item
                    .get("nodeId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        self_err(
                            "MISSING_NODE_ID",
                            "Each item in `screens` requires non-empty `nodeId`.",
                        )
                    })?;
                let raw_html = item
                    .get("html")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        self_err(
                            "MISSING_HTML",
                            "Each item in `screens` requires non-empty `html`.",
                        )
                    })?;
                let clean_html = super::design_tournament::sanitize_llm_tournament_html(raw_html)
                    .map_err(|reason| {
                    self_err("SANDBOX_POLICY_VIOLATION", &reason.to_string())
                })?;
                let sha = compute_sha256_hex(clean_html.as_bytes());
                let patch_sid = match req_portal_key.as_deref() {
                    Some(pk) if pk != "default" => format!("{pk}::{node_id}"),
                    _ => node_id.to_string(),
                };
                let next_rev: i64 = tx
                    .query_row(
                        "SELECT COALESCE(MAX(ast_revision), 0) + 1 FROM screen_artifact_patches
                         WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3",
                        params![proj.tenant_id, proj.id, patch_sid],
                        |r| r.get(0),
                    )
                    .map_err(|e| self_err("DB_ERROR", &format!("query screen patch rev: {e}")))?;
                tx.execute(
                    "INSERT INTO screen_artifact_patches
                        (id, tenant_id, project_id, session_id, screen_id, ast_revision, base_artifact_sha, result_artifact_sha, ff_id, op_kind, apply_tier, reconciled_ff_ids, html_snapshot, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 'mcp-screen', 'TEXT_EDIT', 'INSTANT_UNDO', 0, ?8, ?9)",
                    params![Uuid::new_v4().to_string(), proj.tenant_id, proj.id, target_session_id, patch_sid, next_rev, sha, clean_html, now],
                )
                .map_err(|e| self_err("DB_ERROR", &format!("insert screen patch: {e}")))?;
                saved_dtos.push(json!({
                    "screenId": node_id,
                    "portalKey": req_portal_key.as_deref().unwrap_or("default"),
                    "revision": next_rev,
                    "sha256": sha,
                    "byteSize": clean_html.len(),
                }));
                audit_inputs.push((node_id.to_string(), clean_html.clone()));
                events.push(json!({
                    "kind": "screen-updated",
                    "type": "SCREEN_UPDATED",
                    "projectId": proj.id,
                    "screenId": node_id,
                    "portalKey": req_portal_key.as_deref().unwrap_or("default"),
                    "html": clean_html,
                }));
            }
            let target_session_id = self.resolve_mcp_write_session_id(args);
            let target_pk_for_audit = req_portal_key.as_deref().unwrap_or("default");
            let scoped_graph_id: String = tx
                .query_row(
                    "SELECT id FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 AND portal_key = ?4 LIMIT 1",
                    params![proj.tenant_id, proj.id, target_session_id, target_pk_for_audit],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?
                .unwrap_or_else(|| "__nonexistent__".to_string());
            let audit_refs: Vec<(&str, &str)> = audit_inputs
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str()))
                .collect();
            let parity_audit = super::dag_compound_layout::audit_screens_dag_parity(
                &tx,
                &proj.tenant_id,
                &proj.id,
                Some(scoped_graph_id.as_str()),
                &audit_refs,
            );
            let payload = json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "savedCount": saved_dtos.len(),
                "screens": saved_dtos,
                "parityAudit": parity_audit,
                "idempotentReplay": false,
            });
            self.write_cached_idempotency(&tx, "cowok_screen_studio", eff_key, &payload);
            tx.commit()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            return Ok((
                payload,
                format!("Batch-saved {} screens", saved_dtos.len()),
                events,
            ));
        }

        if action == "upsert_screen" {
            let eff_key = args
                .get("idempotencyKey")
                .and_then(Value::as_str)
                .or(idempotency_key);
            if let Some(cached) = self.read_cached_idempotency(conn, "cowok_screen_studio", eff_key)
            {
                return Ok((cached, "cowok_screen_studio replay".to_string(), Vec::new()));
            }
            let node_id = args
                .get("nodeId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    self_err(
                        "MISSING_NODE_ID",
                        "upsert_screen requires non-empty `nodeId`.",
                    )
                })?;
            let raw_html = args
                .get("html")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    self_err("MISSING_HTML", "upsert_screen requires non-empty `html`.")
                })?;
            let clean_html = super::design_tournament::sanitize_llm_tournament_html(raw_html)
                .map_err(|reason| self_err("SANDBOX_POLICY_VIOLATION", &reason.to_string()))?;
            let sha = compute_sha256_hex(clean_html.as_bytes());
            let req_portal_key = resolve_mcp_portal_key(args, false)?;
            let now = Utc::now().timestamp_millis();
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;

            let target_session_id = self.resolve_mcp_write_session_id(args);
            let target_pk_for_audit = req_portal_key.as_deref().unwrap_or("default");
            let scoped_graph_id: String = tx
                .query_row(
                    "SELECT id FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 AND portal_key = ?4 LIMIT 1",
                    params![proj.tenant_id, proj.id, target_session_id, target_pk_for_audit],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?
                .unwrap_or_else(|| "__nonexistent__".to_string());
            let patch_sid = match req_portal_key.as_deref() {
                Some(pk) if pk != "default" => format!("{pk}::{node_id}"),
                _ => node_id.to_string(),
            };
            let next_rev: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(ast_revision), 0) + 1 FROM screen_artifact_patches
                     WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3",
                    params![proj.tenant_id, proj.id, patch_sid],
                    |r| r.get(0),
                )
                .map_err(|e| self_err("DB_ERROR", &format!("query screen patch rev: {e}")))?;
            tx.execute(
                "INSERT INTO screen_artifact_patches
                    (id, tenant_id, project_id, session_id, screen_id, ast_revision, base_artifact_sha, result_artifact_sha, ff_id, op_kind, apply_tier, reconciled_ff_ids, html_snapshot, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 'mcp-screen', 'TEXT_EDIT', 'INSTANT_UNDO', 0, ?8, ?9)",
                params![Uuid::new_v4().to_string(), proj.tenant_id, proj.id, target_session_id, patch_sid, next_rev, sha, clean_html, now],
            )
            .map_err(|e| self_err("DB_ERROR", &format!("insert screen patch: {e}")))?;

            let parity_audit = super::dag_compound_layout::audit_screens_dag_parity(
                &tx,
                &proj.tenant_id,
                &proj.id,
                Some(scoped_graph_id.as_str()),
                &[(node_id, clean_html.as_str())],
            );
            let payload = json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "screenId": node_id,
                "portalKey": req_portal_key.as_deref().unwrap_or("default"),
                "revision": next_rev,
                "sha256": sha,
                "byteSize": clean_html.len(),
                "parityAudit": parity_audit,
                "idempotentReplay": false,
            });
            self.write_cached_idempotency(&tx, "cowok_screen_studio", eff_key, &payload);
            tx.commit()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let evt = json!({
                "kind": "screen-updated",
                "type": "SCREEN_UPDATED",
                "projectId": proj.id,
                "screenId": node_id,
                "html": clean_html,
            });
            return Ok((
                payload,
                format!("Saved screen {node_id} (rev {next_rev})"),
                vec![evt],
            ));
        }

        if action == "get" {
            let sid = args
                .get("nodeId")
                .and_then(Value::as_str)
                .unwrap_or("default");
            let req_portal_key = resolve_mcp_portal_key(args, false)?;
            let target_session_id =
                self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
            let patch_sid = match req_portal_key.as_deref() {
                Some(pk) if pk != "default" => format!("{pk}::{sid}"),
                _ => sid.to_string(),
            };
            let row: Option<(i64, String)> = conn
                .query_row(
                    "SELECT ast_revision, html_snapshot FROM screen_artifact_patches
                     WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                       AND (session_id = ?4 OR session_id IS NULL)
                     ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC
                     LIMIT 1",
                    params![proj.tenant_id, proj.id, patch_sid, target_session_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| {
                    self_err(
                        "DB_ERROR",
                        &format!("Failed reading screen_artifact_patches: {e}"),
                    )
                })?;
            let Some((rev, html)) = row else {
                return Err(self_err(
                    "SCREEN_NOT_FOUND",
                    &format!("No saved HTML found for screen '{sid}'."),
                ));
            };
            return Ok((
                json!({
                    "resolvedProject": { "id": proj.id, "slug": proj.slug },
                    "screenId": sid,
                    "portalKey": req_portal_key.as_deref().unwrap_or("default"),
                    "revision": rev,
                    "html": html,
                }),
                format!("Read screen {sid} rev {rev}"),
                Vec::new(),
            ));
        }

        let target_session_id =
            self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
        let list_portal_key = resolve_mcp_portal_key(args, true)?;
        let screens: Vec<Value> = match list_portal_key.as_deref() {
            Some(pk) if pk != "default" && pk != "all" => {
                let prefix = format!("{pk}::");
                let escaped = pk
                    .replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_");
                let like_pattern = format!("{escaped}::%");
                let mut stmt = conn
                    .prepare(
                        "WITH ranked AS (
                            SELECT screen_id, ast_revision, LENGTH(html_snapshot) AS byte_len,
                                   ROW_NUMBER() OVER (
                                       PARTITION BY screen_id
                                       ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                                   ) AS rn
                            FROM screen_artifact_patches
                            WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id LIKE ?3 ESCAPE '\\'
                              AND (session_id = ?4 OR session_id IS NULL)
                         )
                         SELECT screen_id, ast_revision, byte_len
                         FROM ranked WHERE rn = 1 ORDER BY screen_id ASC",
                    )
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
                let rows: Vec<Value> = stmt
                    .query_map(
                        params![proj.tenant_id, proj.id, like_pattern, target_session_id],
                        |r| {
                            let raw_id: String = r.get(0)?;
                            let clean_id =
                                raw_id.strip_prefix(&prefix).unwrap_or(&raw_id).to_string();
                            Ok(json!({
                                "screenId": clean_id,
                                "portalKey": pk,
                                "revision": r.get::<_, i64>(1)?,
                                "byteSize": r.get::<_, i64>(2)?,
                            }))
                        },
                    )
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?
                    .flatten()
                    .collect();
                rows
            }
            Some("default") => {
                let mut stmt = conn
                    .prepare(
                        "WITH ranked AS (
                            SELECT screen_id, ast_revision, LENGTH(html_snapshot) AS byte_len,
                                   ROW_NUMBER() OVER (
                                       PARTITION BY screen_id
                                       ORDER BY CASE WHEN session_id = ?3 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                                   ) AS rn
                            FROM screen_artifact_patches
                            WHERE tenant_id = ?1 AND project_id = ?2 AND instr(screen_id, '::') = 0
                              AND (session_id = ?3 OR session_id IS NULL)
                         )
                         SELECT screen_id, ast_revision, byte_len
                         FROM ranked WHERE rn = 1 ORDER BY screen_id ASC",
                    )
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
                let rows: Vec<Value> = stmt
                    .query_map(params![proj.tenant_id, proj.id, target_session_id], |r| {
                        Ok(json!({
                            "screenId": r.get::<_, String>(0)?,
                            "portalKey": "default",
                            "revision": r.get::<_, i64>(1)?,
                            "byteSize": r.get::<_, i64>(2)?,
                        }))
                    })
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?
                    .flatten()
                    .collect();
                rows
            }
            _ => {
                let mut stmt = conn
                    .prepare(
                        "WITH ranked AS (
                            SELECT screen_id, ast_revision, LENGTH(html_snapshot) AS byte_len,
                                   ROW_NUMBER() OVER (
                                       PARTITION BY screen_id
                                       ORDER BY CASE WHEN session_id = ?3 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                                   ) AS rn
                            FROM screen_artifact_patches
                            WHERE tenant_id = ?1 AND project_id = ?2
                              AND (session_id = ?3 OR session_id IS NULL)
                         )
                         SELECT screen_id, ast_revision, byte_len
                         FROM ranked WHERE rn = 1 ORDER BY screen_id ASC",
                    )
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
                let rows: Vec<Value> = stmt
                    .query_map(params![proj.tenant_id, proj.id, target_session_id], |r| {
                        let raw_id: String = r.get(0)?;
                        let (pk, sid) = match raw_id.split_once("::") {
                            Some((p, s)) => (p.to_string(), s.to_string()),
                            None => ("default".to_string(), raw_id.clone()),
                        };
                        Ok(json!({
                            "screenId": sid,
                            "portalKey": pk,
                            "revision": r.get::<_, i64>(1)?,
                            "byteSize": r.get::<_, i64>(2)?,
                        }))
                    })
                    .map_err(|e| self_err("DB_ERROR", &e.to_string()))?
                    .flatten()
                    .collect();
                rows
            }
        };
        Ok((
            json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "screens": screens,
            }),
            format!("Listed {} screen(s)", screens.len()),
            Vec::new(),
        ))
    }

    fn exec_brand_and_patterns(
        &self,
        conn: &mut Connection,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let action = args
            .get("action")
            .and_then(Value::as_str)
            .unwrap_or("get")
            .trim()
            .to_ascii_lowercase();
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;

        if action == "lock_ux_patterns" {
            let eff_key = args
                .get("idempotencyKey")
                .and_then(Value::as_str)
                .or(idempotency_key);
            if let Some(cached) =
                self.read_cached_idempotency(conn, "cowok_brand_and_patterns", eff_key)
            {
                return Ok((
                    cached,
                    "cowok_brand_and_patterns replay".to_string(),
                    Vec::new(),
                ));
            }
            let nav = args
                .get("selectedNavigation")
                .and_then(Value::as_str)
                .unwrap_or("Sidebar + Contextual Topbar");
            let patterns = args.get("patterns").cloned().unwrap_or_else(|| json!([]));
            let patterns_json =
                serde_json::to_string(&patterns).unwrap_or_else(|_| "[]".to_string());
            let now = Utc::now().timestamp_millis();
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;

            tx.execute(
                "INSERT INTO project_ux_patterns
                    (tenant_id, project_id, patterns_json, selected_navigation, revision, locked_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)
                 ON CONFLICT(tenant_id, project_id) DO UPDATE SET
                    patterns_json = excluded.patterns_json,
                    selected_navigation = excluded.selected_navigation,
                    revision = project_ux_patterns.revision + 1,
                    locked_at = excluded.locked_at,
                    updated_at = excluded.updated_at",
                params![proj.tenant_id, proj.id, patterns_json, nav, now],
            )
            .map_err(|e| self_err("DB_ERROR", &format!("upsert project_ux_patterns: {e}")))?;

            let rev: i64 = tx
                .query_row(
                    "SELECT revision FROM project_ux_patterns WHERE tenant_id = ?1 AND project_id = ?2",
                    params![proj.tenant_id, proj.id],
                    |r| r.get(0),
                )
                .unwrap_or(1);

            let receipt = json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "locked": true,
                "selectedNavigation": nav,
                "patterns": patterns,
                "revision": rev,
                "idempotentReplay": false,
            });
            self.write_cached_idempotency(&tx, "cowok_brand_and_patterns", eff_key, &receipt);
            tx.commit()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let evt = json!({
                "kind": "ux-patterns-locked",
                "type": "UX_PATTERNS_UPDATED",
                "projectId": proj.id,
                "selectedNavigation": nav,
                "revision": rev,
            });
            return Ok((
                receipt,
                format!("Locked Stage 3 UX patterns (rev {rev})"),
                vec![evt],
            ));
        }

        if action == "set_brand" {
            let eff_key = args
                .get("idempotencyKey")
                .and_then(Value::as_str)
                .or(idempotency_key);
            if let Some(cached) =
                self.read_cached_idempotency(conn, "cowok_brand_and_patterns", eff_key)
            {
                return Ok((
                    cached,
                    "cowok_brand_and_patterns replay".to_string(),
                    Vec::new(),
                ));
            }
            let brand_md = args
                .get("prompt")
                .or_else(|| args.get("brandMarkdown"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    self_err(
                        "MISSING_BRAND_PROMPT",
                        "set_brand requires non-empty `prompt` (or `brandMarkdown`).",
                    )
                })?;
            let sha = compute_sha256_hex(brand_md.as_bytes());
            let now = Utc::now().timestamp_millis();
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;

            tx.execute(
                "INSERT INTO hidden_spec_documents
                    (id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at)
                 VALUES (?1, ?2, ?3, '02_BRAND_IDENTITY', 1, ?4, ?5, ?6)
                 ON CONFLICT(tenant_id, project_id, spec_key) DO UPDATE SET
                    revision = hidden_spec_documents.revision + 1,
                    content_sha256 = excluded.content_sha256,
                    content_markdown = excluded.content_markdown,
                    updated_at = excluded.updated_at",
                params![Uuid::new_v4().to_string(), proj.tenant_id, proj.id, sha, brand_md, now],
            )
            .map_err(|e| self_err("DB_ERROR", &format!("upsert 02_BRAND_IDENTITY: {e}")))?;
            let rev: i64 = tx
                .query_row(
                    "SELECT revision FROM hidden_spec_documents
                     WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '02_BRAND_IDENTITY'",
                    params![proj.tenant_id, proj.id],
                    |r| r.get(0),
                )
                .unwrap_or(1);
            let receipt = json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "brandUpdated": true,
                "specKey": "02_BRAND_IDENTITY",
                "revision": rev,
                "sha256": sha,
                "brandExcerpt": brand_md.chars().take(240).collect::<String>(),
                "idempotentReplay": false,
            });
            self.write_cached_idempotency(&tx, "cowok_brand_and_patterns", eff_key, &receipt);
            tx.commit()
                .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
            let evt = json!({
                "kind": "brand-updated",
                "type": "BRAND_IDENTITY_UPDATED",
                "projectId": proj.id,
                "revision": rev,
            });
            return Ok((
                receipt,
                format!("Persisted Brand Identity (rev {rev})"),
                vec![evt],
            ));
        }

        if action == "launch_tournament" {
            let evt = json!({
                "kind": "launch-tournament",
                "type": "TOURNAMENT_OPEN",
                "projectId": proj.id,
                "prompt": args.get("prompt").and_then(Value::as_str).unwrap_or(&proj.product_brief),
            });
            return Ok((
                json!({
                    "resolvedProject": { "id": proj.id, "slug": proj.slug },
                    "tournamentTriggered": true,
                    "recommendedEndpoint": "/api/v1/tournament/start",
                }),
                "Triggered Design Tournament launch event".to_string(),
                vec![evt],
            ));
        }

        let row: Option<(String, String, i64, Option<i64>)> = conn
            .query_row(
                "SELECT patterns_json, selected_navigation, revision, locked_at
                 FROM project_ux_patterns WHERE tenant_id = ?1 AND project_id = ?2",
                params![proj.tenant_id, proj.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| {
                self_err(
                    "DB_ERROR",
                    &format!("Failed reading project_ux_patterns: {e}"),
                )
            })?;

        let (patterns, nav, rev, locked_at) = match row {
            Some((pj, n, r, la)) => (
                serde_json::from_str::<Value>(&pj).unwrap_or_else(|_| json!([])),
                n,
                r,
                la,
            ),
            None => (json!([]), String::new(), 0, None),
        };
        Ok((
            json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "selectedNavigation": nav,
                "patterns": patterns,
                "revision": rev,
                "lockedAt": locked_at,
            }),
            format!("Read UX patterns & brand state (rev {rev})"),
            Vec::new(),
        ))
    }

    fn exec_qc_audit(
        &self,
        conn: &Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let html_arg = args
            .get("html")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let html = match html_arg {
            Some(h) => h,
            None => {
                let proj =
                    self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
                let sid = args
                    .get("nodeId")
                    .and_then(Value::as_str)
                    .unwrap_or("default");
                let req_portal_key = resolve_mcp_portal_key(args, false)?;
                let target_session_id =
                    self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
                let patch_sid = match req_portal_key.as_deref() {
                    Some(pk) if pk != "default" => format!("{pk}::{sid}"),
                    _ => sid.to_string(),
                };
                let query_res = if req_portal_key.as_deref().unwrap_or("default") == "default"
                    && sid == "default"
                {
                    conn.query_row(
                        "SELECT html_snapshot FROM screen_artifact_patches
                         WHERE tenant_id = ?1 AND project_id = ?2 AND instr(screen_id, '::') = 0
                           AND (session_id = ?3 OR session_id IS NULL)
                         ORDER BY CASE WHEN session_id = ?3 THEN 0 ELSE 1 END, ast_revision DESC
                         LIMIT 1",
                        params![proj.tenant_id, proj.id, target_session_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                } else {
                    conn.query_row(
                        "SELECT html_snapshot FROM screen_artifact_patches
                         WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                           AND (session_id = ?4 OR session_id IS NULL)
                         ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC
                         LIMIT 1",
                        params![proj.tenant_id, proj.id, patch_sid, target_session_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                };
                query_res
                    .map_err(|e| {
                        self_err(
                            "DB_ERROR",
                            &format!("Failed querying screen_artifact_patches: {e}"),
                        )
                    })?
                    .unwrap_or_else(|| {
                        "<html><body><main><h1>Empty Screen</h1></main></body></html>".to_string()
                    })
            }
        };

        let sanitizer_result = super::design_tournament::sanitize_llm_tournament_html(&html);
        let (safe, sanitizer_error, audited_html) = match sanitizer_result {
            Ok(clean) => (true, Value::Null, clean),
            Err(err) => (false, json!(err.to_string()), html),
        };
        let qc = super::design_tournament::audit_variant_html_qc(&audited_html, 1, false);
        let verdict =
            if safe && qc.contrast_passed && qc.responsive_passed && qc.semantic_tokens_passed {
                "PASS"
            } else {
                "FAIL"
            };
        Ok((
            json!({
                "verdict": verdict,
                "sandboxSafe": safe,
                "sanitizerError": sanitizer_error,
                "qcScore": qc.score,
                "contrastPassed": qc.contrast_passed,
                "minContrastRatio": qc.min_contrast_ratio,
                "responsivePassed": qc.responsive_passed,
                "semanticTokensPassed": qc.semantic_tokens_passed,
            }),
            format!("QC Audit {verdict} score {}/100 (safe={safe})", qc.score),
            Vec::new(),
        ))
    }

    fn exec_export_and_specs(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let action = args
            .get("action")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let has_write_payload = args.get("specs").and_then(Value::as_array).is_some()
            || ((args.get("specKey").is_some() || args.get("spec_key").is_some())
                && (args.get("contentMarkdown").is_some()
                    || args.get("content_markdown").is_some()));
        if matches!(
            action.as_str(),
            "upsert" | "upsert_spec" | "write" | "batch_upsert_specs" | "write_specs"
        ) || (action.is_empty() && has_write_payload)
        {
            return self.exec_write_specs(conn, args);
        }
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
        let req_portal_key = resolve_mcp_portal_key(args, true)?;
        let target_session_id =
            self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
        let (pages, _) = super::cognitive_studio::load_project_sketch_pages_for_portal_in_session(
            conn,
            &proj.tenant_id,
            &proj.id,
            req_portal_key.as_deref(),
            Some(&target_session_id),
        );
        let screen_ids: Vec<String> = pages.iter().map(|p| p.screen_id.clone()).collect();
        let combined_html = super::cognitive_studio::combine_project_pages_for_fe_contract(&pages);
        let fe_draft = extract_fe_data_contract(&proj.id, "all-screens", &combined_html);
        let fe_ts = render_fe_data_contract_ts(&fe_draft);

        let mut living_specs =
            Vec::with_capacity(super::cognitive_studio::CANONICAL_HIDDEN_SPECS.len());
        for (spec_key, spec_title) in super::cognitive_studio::CANONICAL_HIDDEN_SPECS {
            let stored: Option<(i64, String)> = conn
                .query_row(
                    "SELECT revision, content_markdown
                     FROM hidden_spec_documents
                     WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = ?3",
                    params![&proj.tenant_id, &proj.id, spec_key],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &format!("load living spec {spec_key}: {e}")))?;
            let (revision, source, content_markdown) = match stored {
                Some((rev, md)) if !md.trim().is_empty() => (rev, "persisted", md),
                _ => {
                    let synthesized = super::cognitive_studio::synthesize_project_hidden_spec(
                        conn,
                        &proj.tenant_id,
                        &proj.id,
                        spec_key,
                        spec_title,
                    );
                    (0, "synthesized", synthesized)
                }
            };
            living_specs.push(json!({
                "specKey": spec_key,
                "title": spec_title,
                "path": format!(".cowok-design/specs/{spec_key}.md"),
                "revision": revision,
                "source": source,
                "contentSha256": compute_sha256_hex(content_markdown.as_bytes()),
                "contentMarkdown": content_markdown,
            }));
        }

        Ok((
            json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "screenIds": screen_ids,
                "livingSpecCount": living_specs.len(),
                "livingSpecs": living_specs,
                "feContractFieldCount": fe_draft.view_model_fields.len(),
                "feContractActionCount": fe_draft.action_inputs.len(),
                "feContractPreview": fe_ts.chars().take(1800).collect::<String>(),
                "stageNote": "Final Step 6 artifact + 01..09 Living Specs ready for export_bundler.",
            }),
            format!(
                "Synthesized {} living specs and FE contract ({} fields, {} screens)",
                super::cognitive_studio::CANONICAL_HIDDEN_SPECS.len(),
                fe_draft.view_model_fields.len(),
                screen_ids.len()
            ),
            Vec::new(),
        ))
    }

    fn exec_write_specs(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
        let mut items: Vec<(String, String)> = Vec::new();
        if let Some(spec_arr) = args.get("specs").and_then(Value::as_array) {
            if spec_arr.is_empty() || spec_arr.len() > 18 {
                return Err(self_err(
                    "INVALID_BATCH_SIZE",
                    "specs array must contain between 1 and 18 entries.",
                ));
            }
            for (idx, entry) in spec_arr.iter().enumerate() {
                let key = entry
                    .get("specKey")
                    .or_else(|| entry.get("spec_key"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let md = entry
                    .get("contentMarkdown")
                    .or_else(|| entry.get("content_markdown"))
                    .or_else(|| entry.get("content"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if key.is_empty() || md.trim().is_empty() {
                    return Err(self_err(
                        "SPEC_WRITE_REJECTED",
                        &format!(
                            "specs[{idx}] must include non-empty `specKey` and non-empty `contentMarkdown`."
                        ),
                    ));
                }
                items.push((key.to_string(), md.to_string()));
            }
        } else {
            let key = args
                .get("specKey")
                .or_else(|| args.get("spec_key"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let md = args
                .get("contentMarkdown")
                .or_else(|| args.get("content_markdown"))
                .or_else(|| args.get("content"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if !key.is_empty() && !md.trim().is_empty() {
                items.push((key.to_string(), md.to_string()));
            }
        }

        if items.is_empty() {
            return Err(self_err(
                "MISSING_SPEC_PAYLOAD",
                "Provide either { specKey, contentMarkdown } or specs: [{ specKey, contentMarkdown }] (valid keys: PROJECT_CONTEXT.md, BLUEPRINT.md, SURFACE_SPECS.md, DATA_CONTRACT.md, CRAFT_AND_INTERACTION.md, QA_AND_BINDING.md, or 01_PRODUCT_BRIEF..09_QA_ACCEPTANCE).",
            ));
        }

        let persisted = super::cognitive_studio::persist_hidden_specs_batch(
            conn,
            &proj.tenant_id,
            &proj.id,
            &items,
        )
        .map_err(|msg| self_err("SPEC_WRITE_REJECTED", &msg))?;

        let mut updated_specs = Vec::with_capacity(persisted.len());
        let mut updated_keys = Vec::with_capacity(persisted.len());
        let mut all_mirrored = !persisted.is_empty();
        let mut any_mirrored = false;
        for (canonical_key, revision, sha, mirrored) in persisted {
            all_mirrored &= mirrored;
            any_mirrored |= mirrored;
            updated_keys.push(canonical_key.to_string());
            updated_specs.push(json!({
                "specKey": canonical_key,
                "path": format!(".cowok-design/specs/{canonical_key}.md"),
                "revision": revision,
                "contentSha256": sha,
                "mirroredToWorkspace": mirrored,
            }));
        }

        let count = updated_specs.len();
        let note = if all_mirrored {
            "Specs persisted to SQLite (revision >= 1) and mirrored to .cowok-design/specs/."
        } else if any_mirrored {
            "Specs persisted to SQLite (revision >= 1); workspace disk mirroring succeeded for some entries and was skipped where workspace directory was unavailable."
        } else {
            "Specs persisted to SQLite (revision >= 1) only; workspace folder unavailable so .cowok-design/specs/ disk mirroring was skipped."
        };
        Ok((
            json!({
                "resolvedProject": { "id": proj.id, "slug": proj.slug },
                "updatedCount": count,
                "updatedSpecs": updated_specs,
                "note": note,
            }),
            format!("Persisted {count} official project living spec(s) to SQLite."),
            vec![json!({
                "type": "SPECS_UPDATED",
                "projectId": proj.id,
                "updatedSpecKeys": updated_keys,
            })],
        ))
    }

    fn exec_submit_feedback(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let message = args
            .get("message")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                self_err(
                    "MISSING_MESSAGE",
                    "cowok_submit_feedback requires non-empty `message`.",
                )
            })?;
        let proj = self
            .resolve_project(conn, args.get("project").and_then(Value::as_str))
            .ok();
        let category = args
            .get("category")
            .and_then(Value::as_str)
            .unwrap_or("design_critique");
        let now = Utc::now().timestamp_millis();
        let fb_id = Uuid::new_v4().to_string();
        let summary = format!(
            "[{category}] {}",
            message.chars().take(180).collect::<String>()
        );
        conn.execute(
            "INSERT INTO mcp_external_activity_logs
                (id, tenant_id, project_id, actor_kind, host_client, method_name, tool_name, permission_tier, status, latency_ms, summary, created_at)
             VALUES (?1, ?2, ?3, 'MCP_CLIENT', 'cowok-mcp', 'tools/call', 'cowok_submit_feedback', 'REVISE_PROPOSE', 'OK', 0, ?4, ?5)",
            params![
                fb_id,
                self.tenant_id,
                proj.as_ref().map(|p| p.id.as_str()),
                summary,
                now
            ],
        )
        .map_err(|e| self_err("DB_ERROR", &format!("Failed persisting feedback log: {e}")))?;
        let evt = json!({
            "kind": "feedback-recorded",
            "type": "FEEDBACK_RECORDED",
            "feedbackId": fb_id,
            "category": category,
            "projectId": proj.as_ref().map(|p| p.id.clone()),
        });
        Ok((
            json!({ "recorded": true, "feedbackId": fb_id, "category": category, "summary": summary }),
            format!("Recorded feedback {fb_id}"),
            vec![evt],
        ))
    }

    fn exec_create_project(
        &self,
        conn: &mut Connection,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let eff_key = args
            .get("idempotencyKey")
            .and_then(Value::as_str)
            .or(idempotency_key);
        if let Some(cached) = self.read_cached_idempotency(conn, "cowok_create_project", eff_key) {
            return Ok((
                cached,
                "cowok_create_project replay".to_string(),
                Vec::new(),
            ));
        }
        let name = args
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                self_err(
                    "MISSING_NAME",
                    "cowok_create_project requires non-empty `name`.",
                )
            })?;
        let pid = Uuid::new_v4().to_string();
        let slug = args
            .get("slug")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                let base: String = name
                    .to_ascii_lowercase()
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                    .collect();
                let compact = base.trim_matches('-');
                let prefix = if compact.is_empty() {
                    "project"
                } else {
                    compact
                };
                format!(
                    "{}-{}",
                    prefix.chars().take(36).collect::<String>(),
                    &pid[..8]
                )
            });
        let brief = args
            .get("productBrief")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let now = Utc::now().timestamp_millis();
        let proj_ws = self
            .workspace_root
            .join(".cowok-design")
            .join("projects")
            .join(&pid)
            .to_string_lossy()
            .into_owned();
        let code = format!("CWK-{}", pid[..6].to_ascii_uppercase());
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| self_err("STORAGE_BUSY", &e.to_string()))?;
        tx.execute(
            "INSERT INTO projects (
                id, tenant_id, slug, name, workspace_root, product_brief,
                inherit_brand_from_project_id, project_code, provenance, status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, 'scratch', 'ACTIVE', ?8, ?8)",
            params![pid, self.tenant_id, slug, name, proj_ws, brief, code, now],
        )
        .map_err(|e| self_err("DB_ERROR", &format!("create project: {e}")))?;
        let receipt = json!({
            "projectId": pid,
            "resolvedProject": { "id": pid, "slug": slug, "name": name },
            "slug": slug,
            "name": name,
            "projectCode": code,
            "status": "ACTIVE",
            "idempotentReplay": false,
        });
        self.write_cached_idempotency(&tx, "cowok_create_project", eff_key, &receipt);
        tx.commit()
            .map_err(|e| self_err("DB_ERROR", &e.to_string()))?;
        Ok((
            receipt,
            format!("Created project {slug} ({pid})"),
            Vec::new(),
        ))
    }

    fn load_decision_policy_and_creds(
        &self,
        conn: &Connection,
        project_id: &str,
    ) -> (DecisionPolicy, Vec<ByokCredential>) {
        let row: Option<(String, String, Option<String>)> = match conn
            .query_row(
                "SELECT decision_mode, selected_decision_model, endpoint_override
                 FROM decision_engine_prefs
                 WHERE tenant_id = ?1 AND project_id IN (?2, '__global__')
                 ORDER BY CASE WHEN project_id = ?2 THEN 0 ELSE 1 END
                 LIMIT 1",
                params![self.tenant_id, project_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
        {
            Ok(v) => v,
            Err(e) => {
                eprintln!("[mcp_sqlite_backend] load_decision_policy_and_creds failed: {e}");
                None
            }
        };
        let policy = match row {
            Some((m, md, ep)) => DecisionPolicy {
                decision_mode: DecisionMode::from_db_str(&m).unwrap_or(DecisionMode::LocalOnly),
                selected_model: DecisionModelId::from_db_str(&md)
                    .unwrap_or(DecisionModelId::TypesafeJev),
                endpoint_override: ep.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            },
            None => DecisionPolicy::default(),
        };
        if policy.decision_mode == DecisionMode::LocalOnly {
            return (policy, Vec::new());
        }
        let store = VaultStore::from_workspace_root(self.registry.pool().workspace_root());
        let scoped_prefix = format!("tenant::{}::", self.tenant_id.trim());
        let mut creds = Vec::new();
        if let Ok(secrets) = store.unseal_secrets(None) {
            for (raw_key, secret_val) in secrets {
                let raw = secret_val.trim();
                if raw.is_empty() {
                    continue;
                }
                let prov_opt = if let Some(rest) = raw_key.strip_prefix(&scoped_prefix) {
                    Some(rest)
                } else if self.tenant_id.trim() == "local-default"
                    && !raw_key.starts_with("tenant::")
                {
                    Some(raw_key.as_str())
                } else {
                    None
                };
                let Some(pid) = prov_opt else {
                    continue;
                };
                if matches!(
                    pid.to_ascii_lowercase().as_str(),
                    "gemini_decision_1"
                        | "gemini-decision-1"
                        | "google_ai_studio"
                        | "typesafe"
                        | "typesafe_jev"
                ) {
                    creds.push(ByokCredential {
                        provider_id: pid.to_string(),
                        api_key: zeroize::Zeroizing::new(raw.to_string()),
                        endpoint_url: None,
                        model_id: None,
                    });
                }
            }
        }
        (policy, creds)
    }

    fn exec_decision_route(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
        let stage_raw = args
            .get("stage")
            .and_then(Value::as_str)
            .unwrap_or("DECISION_1")
            .trim()
            .to_ascii_uppercase();
        let stage = match stage_raw.as_str() {
            "DECISION_1" => CascadeStage::Decision1,
            "DECISION_2" => CascadeStage::Decision2,
            "RUBRIC_SHIELD" => CascadeStage::RubricShield,
            other => {
                return Err(self_err(
                    "INVALID_STAGE",
                    &format!("Unknown stage '{other}'; expected DECISION_1, DECISION_2, or RUBRIC_SHIELD."),
                ));
            }
        };
        let prompt = args
            .get("prompt")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                self_err(
                    "MISSING_PROMPT",
                    "cowok_decision_route requires non-empty `prompt`.",
                )
            })?;
        let context = args.get("context").and_then(Value::as_str).unwrap_or("");
        let mut candidates = Vec::new();
        if let Some(arr) = args.get("candidates").and_then(Value::as_array) {
            for (idx, c) in arr.iter().enumerate() {
                let id = c.get("id").and_then(Value::as_str).unwrap_or("").trim();
                let label = c.get("label").and_then(Value::as_str).unwrap_or(id).trim();
                let text = c
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or(label)
                    .trim();
                if id.is_empty() || label.is_empty() {
                    continue;
                }
                let bps = c
                    .get("deScoreBps")
                    .and_then(Value::as_u64)
                    .map(|v| v.min(10_000) as u32)
                    .unwrap_or_else(|| 9_000u32.saturating_sub((idx as u32) * 500));
                candidates.push(DecisionCandidate {
                    id: id.to_string(),
                    label: label.to_string(),
                    text: text.to_string(),
                    de_score_bps: bps,
                });
            }
        }
        if candidates.is_empty() {
            return Err(self_err(
                "MISSING_CANDIDATES",
                "cowok_decision_route requires at least 1 candidate with `id`, `label`, and `text`.",
            ));
        }

        let (policy, creds) = self.load_decision_policy_and_creds(conn, &proj.id);
        let prefer_ext = args
            .get("preferExternalTier")
            .and_then(Value::as_bool)
            .unwrap_or(policy.decision_mode == DecisionMode::ThirdPartyAllowed);
        let sha = compute_sha256_hex(format!("{}|{}|{}", proj.id, prompt, context).as_bytes());
        let input = DecisionRouteInput {
            project_id: proj.id.clone(),
            stage,
            prompt: prompt.chars().take(600).collect(),
            context: context.chars().take(600).collect(),
            untrusted_artifact_sha256: sha,
            attempt_number: 1,
            prior_verdicts: Vec::new(),
            stale_file_sha256: None,
            current_file_sha256: None,
            candidates,
            rubric_pair: None,
            prefer_external_tier: prefer_ext,
        };
        let tid = self.tenant_id.clone();
        let output = std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| e.to_string())?;
            let creds_arc = Arc::new(creds);
            let mut client =
                DecisionCascadeClient::from_policy(policy.clone()).with_external_timeout_ms(4_500);
            if policy.decision_mode != DecisionMode::LocalOnly {
                client = client.with_vault_lookup(Arc::new(move |_t: &str| (*creds_arc).clone()));
            }
            rt.block_on(client.route(&tid, &input))
                .map_err(|e| e.to_string())
        })
        .join()
        .map_err(|_| self_err("DECISION_WORKER_PANIC", "Decision cascade thread failed"))?
        .map_err(|e| self_err("DECISION_ROUTE_FAILED", &e))?;

        let audit_id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        if let Err(e) = conn.execute(
            "INSERT INTO decision_audit_log (
                id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                stale_file_sha256, latency_ms, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, NULL, ?10, ?11)",
            params![
                audit_id,
                proj.tenant_id,
                proj.id,
                output.cascade_stage.as_db_str(),
                output.tier_used.as_db_str(),
                output.confidence_kind.as_db_str(),
                output.verdict_label,
                i64::from(output.attempt_number.clamp(1, 3)),
                i64::from(output.breaker_tripped),
                output.latency_ms as i64,
                now
            ],
        ) {
            eprintln!("[mcp_sqlite_backend] decision_audit_log insert failed: {e}");
        }
        let payload = json!({
            "resolvedProject": { "id": proj.id, "slug": proj.slug },
            "auditId": audit_id,
            "cascadeStage": output.cascade_stage.as_db_str(),
            "tierUsed": output.tier_used.as_db_str(),
            "confidenceKind": output.confidence_kind.as_db_str(),
            "verdictLabel": output.verdict_label,
            "egressGuarded": output.egress_guarded,
            "latencyMs": output.latency_ms,
        });
        Ok((
            payload,
            format!(
                "Decision {} -> {} ({})",
                stage_raw,
                output.verdict_label,
                output.tier_used.as_db_str()
            ),
            Vec::new(),
        ))
    }

    fn exec_export_html_bundle(
        &self,
        conn: &mut Connection,
        args: &Value,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let proj = self.resolve_project(conn, args.get("project").and_then(Value::as_str))?;
        let html = match args
            .get("html")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(h) => h.to_string(),
            None => {
                let sid = args
                    .get("nodeId")
                    .and_then(Value::as_str)
                    .unwrap_or("default");
                let target_session_id =
                    self.resolve_mcp_read_session_id(conn, &proj.tenant_id, &proj.id, args);
                conn.query_row(
                    "SELECT html_snapshot FROM screen_artifact_patches
                     WHERE tenant_id = ?1 AND project_id = ?2 AND (?3 = 'default' OR screen_id = ?3)
                       AND (session_id = ?4 OR session_id IS NULL)
                     ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC
                     LIMIT 1",
                    params![proj.tenant_id, proj.id, sid, target_session_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| self_err("DB_ERROR", &format!("Failed reading screen_artifact_patches: {e}")))?
                .ok_or_else(|| {
                    self_err(
                        "MISSING_HTML",
                        "Provide `html` or save a screen first with `cowok_screen_studio` (`upsert_screen`).",
                    )
                })?
            }
        };
        let title = args
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&proj.name)
            .to_string();
        let enable_presenter = args
            .get("enablePresenter")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let enable_motion = args
            .get("enableMotionRuntime")
            .and_then(Value::as_bool)
            .or(Some(true));

        let bundled = bundle_offline_html(&OfflineHtmlInput {
            title,
            html,
            inline_css: None,
            cas_assets: BTreeMap::new(),
            enable_presenter,
            enable_motion_runtime: enable_motion,
            max_bytes: Some(MAX_BUNDLE_BYTES),
        })
        .map_err(|e| self_err("EXPORT_FAILED", &e.to_string()))?;

        let export_id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        if let Err(e) = super::split_export::persist_export_audit_run(
            conn,
            &super::split_export::ExportAuditRecord {
                id: &export_id,
                tenant_id: &proj.tenant_id,
                project_id: &proj.id,
                audience_mode: "SHARE_PRESENT",
                format: "OFFLINE_HTML",
                file_name: &bundled.file_name,
                artifact_sha256: &bundled.sha256,
                byte_size: bundled.byte_size,
                external_cdn_refs_count: bundled.external_cdn_refs_count,
                qc_gate_status: "UNSCANNED",
                qc_override_acknowledged: false,
                plugin_status: "NOT_APPLICABLE",
                created_at: now,
            },
        ) {
            eprintln!("[mcp_sqlite_backend] persist_export_audit_run failed: {e}");
        }
        let payload = json!({
            "resolvedProject": { "id": proj.id, "slug": proj.slug },
            "exportId": export_id,
            "layoutMode": if bundled.presenter_enabled { "STAGESHOW_16_9" } else { "LIVE_WEB" },
            "presenterEnabled": bundled.presenter_enabled,
            "fileName": bundled.file_name,
            "sha256": bundled.sha256,
            "byteSize": bundled.byte_size,
            "svgCount": bundled.svg_count,
            "brokenSvgCount": bundled.broken_svg_count,
            "cspHeader": bundled.csp_header,
            "htmlContent": bundled.html_content,
        });
        Ok((
            payload,
            format!(
                "Exported {} ({} bytes, presenter={})",
                bundled.file_name, bundled.byte_size, bundled.presenter_enabled
            ),
            Vec::new(),
        ))
    }

    fn resolve_explicit_scope_target(
        &self,
        conn: &Connection,
        candidate: &str,
        allow_default: bool,
    ) -> Result<String, SelfHealingToolError> {
        if candidate == "default" {
            if allow_default {
                return Ok("default".to_string());
            }
            return Err(self_err(
                "CAPABILITY_FORBIDDEN",
                "Explicit project scope cannot be overridden by 'default'",
            ));
        }
        if let Some(proj_id) = conn
            .query_row(
                "SELECT id FROM projects WHERE (id = ?1 OR slug = ?1) AND tenant_id = ?2 AND trash_deleted_at IS NULL LIMIT 1",
                params![candidate, &self.tenant_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| self_err("STORAGE_ERROR", &format!("project scope check: {e}")))?
        {
            return Ok(proj_id);
        }
        let exists_other_tenant: bool = conn
            .query_row(
                "SELECT 1 FROM projects WHERE (id = ?1 OR slug = ?1) LIMIT 1",
                params![candidate],
                |_| Ok(true),
            )
            .optional()
            .map_err(|e| {
                self_err(
                    "STORAGE_ERROR",
                    &format!("cross-tenant workspace check: {e}"),
                )
            })?
            .unwrap_or(false);
        if exists_other_tenant {
            return Err(self_err(
                "CAPABILITY_FORBIDDEN",
                "Target workspace or project belongs to another tenant",
            ));
        }
        let has_ws_policy: bool = conn
            .query_row(
                "SELECT 1 FROM effective_plugin_states WHERE tenant_id = ?1 AND workspace_id = ?2 LIMIT 1",
                params![&self.tenant_id, candidate],
                |_| Ok(true),
            )
            .optional()
            .map_err(|e| self_err("STORAGE_ERROR", &format!("workspace policy check: {e}")))?
            .unwrap_or(false);
        if has_ws_policy {
            return Ok(candidate.to_string());
        }
        Err(self_err(
            "CAPABILITY_FORBIDDEN",
            &format!("Unknown workspace or project target '{candidate}'"),
        ))
    }

    fn resolve_authz_target_workspace(
        &self,
        conn: &Connection,
        args: &Value,
    ) -> Result<String, SelfHealingToolError> {
        let filter_scope = |key: &str| {
            args.get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != "default-workbench" && *s != "cowok-design-cli")
        };
        let project_vals: Vec<&str> = ["project", "project_id", "projectId"]
            .into_iter()
            .filter_map(&filter_scope)
            .collect();
        let workspace_vals: Vec<&str> = ["workspace_id", "workspaceId"]
            .into_iter()
            .filter_map(&filter_scope)
            .collect();

        let mut resolved: Option<String> = None;
        for cand in &project_vals {
            let target = self.resolve_explicit_scope_target(conn, cand, false)?;
            if resolved.as_ref().is_some_and(|prev| prev != &target) {
                return Err(self_err(
                    "CAPABILITY_FORBIDDEN",
                    "Conflicting project scope arguments",
                ));
            }
            resolved = Some(target);
        }
        for cand in &workspace_vals {
            let target = self.resolve_explicit_scope_target(conn, cand, project_vals.is_empty())?;
            if resolved.as_ref().is_some_and(|prev| prev != &target) {
                return Err(self_err(
                    "CAPABILITY_FORBIDDEN",
                    "Conflicting workspace_id and project scope arguments",
                ));
            }
            resolved = Some(target);
        }
        if let Some(target) = resolved {
            return Ok(target);
        }
        let Some(default_cand) = self.default_project.as_deref().map(str::trim).filter(|s| {
            !s.is_empty()
                && *s != "default"
                && *s != "default-workbench"
                && *s != "cowok-design-cli"
        }) else {
            if let Some(active_id) = conn
                .query_row(
                    "SELECT id FROM projects WHERE tenant_id = ?1 AND trash_deleted_at IS NULL AND status = 'ACTIVE' ORDER BY updated_at DESC LIMIT 1",
                    params![&self.tenant_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| self_err("STORAGE_ERROR", &format!("active project scope check: {e}")))?
            {
                return Ok(active_id);
            }
            return Ok("default".to_string());
        };
        if let Some(proj_id) = conn
            .query_row(
                "SELECT id FROM projects WHERE (id = ?1 OR slug = ?1) AND tenant_id = ?2 AND trash_deleted_at IS NULL LIMIT 1",
                params![default_cand, &self.tenant_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| self_err("STORAGE_ERROR", &format!("default project scope check: {e}")))?
        {
            return Ok(proj_id);
        }
        let has_ws_policy: bool = conn
            .query_row(
                "SELECT 1 FROM effective_plugin_states WHERE tenant_id = ?1 AND workspace_id = ?2 LIMIT 1",
                params![&self.tenant_id, default_cand],
                |_| Ok(true),
            )
            .optional()
            .map_err(|e| self_err("STORAGE_ERROR", &format!("default workspace policy check: {e}")))?
            .unwrap_or(false);
        if has_ws_policy {
            Ok(default_cand.to_string())
        } else {
            Ok("default".to_string())
        }
    }
}

impl McpWorkspaceBackend for SqliteMcpWorkspaceBackend {
    fn handles_tool(&self, tool_name: &str) -> bool {
        matches!(
            tool_name,
            "cowok_discover"
                | "cowok_project_context"
                | "cowok_userflow_graph"
                | "cowok_screen_studio"
                | "cowok_brand_and_patterns"
                | "cowok_qc_audit"
                | "cowok_export_and_specs"
                | "cowok_write_spec"
                | "cowok_spec_store"
                | "cowok_submit_feedback"
                | "cowok_create_project"
                | "cowok_decision_route"
                | "cowok_export_html_bundle"
                | "cowok_web_research"
                | "cowok_workspace_files"
                | "cowok_visual_verify"
                | "cowok_external_mcp_call"
                | "cowok_rea_sandbox_exec"
        )
    }

    fn authorize_capability(
        &self,
        tool_name: &str,
        args: &Value,
    ) -> Result<(), SelfHealingToolError> {
        let mut required_caps: Vec<String> = Vec::new();
        if let Some(cap_id) = mcp_gateway::catalog::required_capability_for_mcp_tool(tool_name) {
            required_caps.push(cap_id);
        }
        if args
            .get("mode")
            .and_then(Value::as_str)
            .is_some_and(|m| m.trim().eq_ignore_ascii_case("rea"))
            && !required_caps.iter().any(|c| c == "rea-upstream")
        {
            required_caps.push("rea-upstream".to_string());
        }
        if required_caps.is_empty() {
            return Ok(());
        }
        let conn = self
            .registry
            .pool()
            .connection()
            .map_err(|e| self_err("STORAGE_BUSY", &format!("SQLite pool busy: {e}")))?;
        // Resolve and cross-check ALL supplied project/workspace scope keys in tool args
        // before falling back to self.default_project. Never let an unknown/permissive
        // `workspace_id` shadow `args.project` or fall back to `"default"`.
        let verified_workspace_id = self.resolve_authz_target_workspace(&conn, args)?;
        let workspace_id = verified_workspace_id.as_str();
        let role = super::plugins::principal_to_workspace_role(&self.principal_role);
        let tier = super::plugins::resolve_server_license_tier(&conn, &self.tenant_id);
        let leases = super::plugins::resolve_server_active_leases(
            &conn,
            &self.tenant_id,
            workspace_id,
            role,
            tier,
            self.is_human_session,
        );
        let enforcer = plugin_host::CapabilityEnforcer::load_with_default_fallback(
            &conn,
            &self.tenant_id,
            workspace_id,
        )
        .map_err(|e| self_err("STORAGE_ERROR", &format!("capability policy load: {e}")))?;
        let ctx = plugin_host::CapabilityContext::new(
            self.tenant_id.clone(),
            workspace_id.to_string(),
            tier,
            role,
            leases,
        )
        .with_command(tool_name);
        for cap_id in &required_caps {
            enforcer
                .authorize(&ctx, cap_id)
                .map_err(|denied| self_err("CAPABILITY_FORBIDDEN", &denied.to_string()))?;
        }
        Ok(())
    }

    fn call_tool(
        &self,
        tool_name: &str,
        args: &Value,
        idempotency_key: Option<&str>,
    ) -> Result<(Value, String, Vec<Value>), SelfHealingToolError> {
        let mut conn = self
            .registry
            .pool()
            .connection()
            .map_err(|e| self_err("STORAGE_BUSY", &format!("SQLite pool busy: {e}")))?;
        match tool_name {
            "cowok_discover" => self.exec_discover(&mut conn, args),
            "cowok_project_context" => self.exec_project_context(&conn, args),
            "cowok_userflow_graph" => self.exec_userflow_graph(&mut conn, args, idempotency_key),
            "cowok_screen_studio" => self.exec_screen_studio(&mut conn, args, idempotency_key),
            "cowok_brand_and_patterns" => {
                self.exec_brand_and_patterns(&mut conn, args, idempotency_key)
            }
            "cowok_qc_audit" => self.exec_qc_audit(&conn, args),
            "cowok_export_and_specs" => self.exec_export_and_specs(&mut conn, args),
            "cowok_write_spec" | "cowok_spec_store" => self.exec_write_specs(&mut conn, args),
            "cowok_submit_feedback" => self.exec_submit_feedback(&mut conn, args),
            "cowok_create_project" => self.exec_create_project(&mut conn, args, idempotency_key),
            "cowok_decision_route" => self.exec_decision_route(&mut conn, args),
            "cowok_export_html_bundle" => self.exec_export_html_bundle(&mut conn, args),
            "cowok_web_research" => {
                let req = super::web_research::WebResearchRequest {
                    action: args
                        .get("action")
                        .and_then(Value::as_str)
                        .unwrap_or("fetch_url")
                        .to_string(),
                    url: args.get("url").and_then(Value::as_str).map(str::to_string),
                    repo: args.get("repo").and_then(Value::as_str).map(str::to_string),
                    query: args
                        .get("query")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    max_bytes: args
                        .get("maxBytes")
                        .or_else(|| args.get("max_bytes"))
                        .and_then(Value::as_u64)
                        .map(|n| n as usize),
                };
                let cfg = super::web_research::WebResearchConfig {
                    // Strictly sourced from server/daemon policy — NEVER trust caller MCP args.
                    web_research_enabled: self.web_research_enabled,
                    agy_allow_web_search: self.agy_allow_web_search,
                    github_token: std::env::var("GITHUB_TOKEN")
                        .ok()
                        .filter(|s| !s.trim().is_empty()),
                };
                let res = match tokio::runtime::Handle::try_current() {
                    Ok(handle) => tokio::task::block_in_place(|| {
                        handle.block_on(super::web_research::execute_web_research(req, &cfg))
                    }),
                    Err(_) => tokio::runtime::Builder::new_current_thread()
                        .enable_all()
                        .build()
                        .map_err(|e| self_err("WEB_RESEARCH_RUNTIME", &format!("tokio init: {e}")))?
                        .block_on(super::web_research::execute_web_research(req, &cfg)),
                };
                match res {
                    Ok(payload) => Ok((
                        payload,
                        "Fetched public web research safely".to_string(),
                        Vec::new(),
                    )),
                    Err(err) => Err(self_err(
                        &err.code,
                        &format!("{}: {}", err.status_label, err.user_message),
                    )),
                }
            }
            "cowok_workspace_files" => {
                let proj =
                    self.resolve_project(&conn, args.get("project").and_then(Value::as_str))?;
                let project_root: PathBuf = conn
                    .query_row(
                        "SELECT workspace_root FROM projects WHERE id = ?1 AND tenant_id = ?2 LIMIT 1",
                        params![proj.id, proj.tenant_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
                    .unwrap_or_else(|| self.registry.pool().workspace_root().to_path_buf());
                let req: super::workspace_files::WorkspaceFilesRequest =
                    serde_json::from_value(args.clone()).map_err(|e| {
                        self_err(
                            "INVALID_ARGUMENTS",
                            &format!("Invalid workspace_files args: {e}"),
                        )
                    })?;
                match super::workspace_files::execute_workspace_files(&project_root, req) {
                    Ok(payload) => Ok((
                        payload,
                        "Inspected workspace files within project jail".to_string(),
                        Vec::new(),
                    )),
                    Err(err) => Err(self_err(&err.code, &err.message)),
                }
            }
            "cowok_visual_verify" => {
                let req: super::visual_verify::VisualVerifyRequest =
                    serde_json::from_value(args.clone()).map_err(|e| {
                        self_err(
                            "INVALID_ARGUMENTS",
                            &format!("Invalid visual_verify args: {e}"),
                        )
                    })?;
                let proj_root: Option<PathBuf> = self
                    .resolve_project(
                        &conn,
                        args.get("project")
                            .or_else(|| args.get("projectId"))
                            .and_then(Value::as_str),
                    )
                    .ok()
                    .map(|proj| {
                        conn.query_row(
                            "SELECT workspace_root FROM projects WHERE id = ?1 AND tenant_id = ?2 LIMIT 1",
                            params![proj.id, proj.tenant_id],
                            |r| r.get::<_, String>(0),
                        )
                        .optional()
                        .ok()
                        .flatten()
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .map(PathBuf::from)
                        .unwrap_or_else(|| self.registry.pool().workspace_root().to_path_buf())
                    });
                if req.artifact_path.is_some() && proj_root.is_none() {
                    return Err(self_err(
                        "PROJECT_ROOT_REQUIRED",
                        "artifactPath requires an active project root for jailed file reads.",
                    ));
                }
                let cas_dir = proj_root
                    .as_ref()
                    .map(|root| root.join(".cowok-design").join("cas"));
                let static_qc_summary = self.exec_qc_audit(&conn, args).ok().map(|(val, _, _)| val);
                match super::visual_verify::run_visual_verify(
                    &req,
                    proj_root.as_deref(),
                    None,
                    cas_dir.as_deref(),
                    static_qc_summary,
                ) {
                    Ok(receipt) => {
                        let summary = if receipt.runtime_available {
                            "Completed live headless visual verification".to_string()
                        } else {
                            "Visual runtime unavailable; static cowok_qc_audit summary attached"
                                .to_string()
                        };
                        let val = serde_json::to_value(&receipt).map_err(|e| {
                            self_err("SERIALIZE_ERROR", &format!("visual_verify receipt: {e}"))
                        })?;
                        Ok((val, summary, Vec::new()))
                    }
                    Err(msg) => Err(self_err("VISUAL_VERIFY_FAILED", &msg)),
                }
            }
            "cowok_external_mcp_call" => {
                let slug = args
                    .get("serverSlug")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| self_err("INVALID_ARGUMENTS", "serverSlug is required"))?;
                let action = args
                    .get("action")
                    .and_then(Value::as_str)
                    .unwrap_or("list_tools");
                let binding = super::outbound_mcp_client::load_registered_external_mcp_binding(
                    &conn,
                    &self.tenant_id,
                    slug,
                )
                .map_err(|err| self_err(&err.code, &err.message))?;
                let verified_workspace_id = self.resolve_authz_target_workspace(&conn, args)?;
                let role = super::plugins::principal_to_workspace_role(&self.principal_role);
                let tier = super::plugins::resolve_server_license_tier(&conn, &self.tenant_id);
                let leases = super::plugins::resolve_server_active_leases(
                    &conn,
                    &self.tenant_id,
                    &verified_workspace_id,
                    role,
                    tier,
                    self.is_human_session,
                );
                let enforcer = plugin_host::CapabilityEnforcer::load_with_default_fallback(
                    &conn,
                    &self.tenant_id,
                    &verified_workspace_id,
                )
                .map_err(|e| self_err("STORAGE_ERROR", &format!("capability policy load: {e}")))?;
                let cap_ctx = plugin_host::CapabilityContext::new(
                    self.tenant_id.clone(),
                    verified_workspace_id,
                    tier,
                    role,
                    leases,
                )
                .with_command("cowok_external_mcp_call");
                let cap_decision = enforcer.authorize(&cap_ctx, "external-mcp").map(|_| ());
                let run_out = match tokio::runtime::Handle::try_current() {
                    Ok(handle) => tokio::task::block_in_place(|| {
                        if action == "call_tool" {
                            let tool_name =
                                args.get("toolName").and_then(Value::as_str).unwrap_or("");
                            let call_args =
                                args.get("arguments").cloned().unwrap_or_else(|| json!({}));
                            let caller_is_mutating = args
                                .get("isMutating")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let (_, classified_mutating) =
                                mcp_gateway::outbound_client::classify_external_tool_permission(
                                    tool_name, None,
                                );
                            let effective_is_mutating = caller_is_mutating || classified_mutating;
                            handle
                                .block_on(
                                    super::outbound_mcp_client::call_external_mcp_tool_with_policy(
                                        &binding,
                                        tool_name,
                                        call_args,
                                        effective_is_mutating,
                                        cap_decision.as_ref().map(|_| ()),
                                    ),
                                )
                                .map(|s| json!({ "content": s }))
                        } else {
                            handle
                                .block_on(
                                    super::outbound_mcp_client::list_external_mcp_tools_with_policy(
                                        &binding,
                                        cap_decision.as_ref().map(|_| ()),
                                    ),
                                )
                                .map(|tools| json!({ "tools": tools }))
                        }
                    }),
                    Err(_) => {
                        let rt = tokio::runtime::Builder::new_current_thread()
                            .enable_all()
                            .build()
                            .map_err(|e| self_err("MCP_RUNTIME", &format!("tokio init: {e}")))?;
                        if action == "call_tool" {
                            let tool_name =
                                args.get("toolName").and_then(Value::as_str).unwrap_or("");
                            let call_args =
                                args.get("arguments").cloned().unwrap_or_else(|| json!({}));
                            let caller_is_mutating = args
                                .get("isMutating")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let (_, classified_mutating) =
                                mcp_gateway::outbound_client::classify_external_tool_permission(
                                    tool_name, None,
                                );
                            let effective_is_mutating = caller_is_mutating || classified_mutating;
                            rt.block_on(
                                super::outbound_mcp_client::call_external_mcp_tool_with_policy(
                                    &binding,
                                    tool_name,
                                    call_args,
                                    effective_is_mutating,
                                    cap_decision.as_ref().map(|_| ()),
                                ),
                            )
                            .map(|s| json!({ "content": s }))
                        } else {
                            rt.block_on(
                                super::outbound_mcp_client::list_external_mcp_tools_with_policy(
                                    &binding,
                                    cap_decision.as_ref().map(|_| ()),
                                ),
                            )
                            .map(|tools| json!({ "tools": tools }))
                        }
                    }
                };
                match run_out {
                    Ok(payload) => Ok((
                        payload,
                        "Executed external MCP call safely".to_string(),
                        Vec::new(),
                    )),
                    Err(err) => Err(self_err(&err.code, &err.message)),
                }
            }
            "cowok_rea_sandbox_exec" => {
                let tier_str = args
                    .get("tier")
                    .and_then(Value::as_str)
                    .unwrap_or("r1_read_only_static");
                let tier = match tier_str {
                    "r2_stateful_sandboxed" => {
                        bot_fleet::sandbox_runtime::SandboxCapabilityTier::R2StatefulSandboxed
                    }
                    "r3_active_instrumentation" => {
                        bot_fleet::sandbox_runtime::SandboxCapabilityTier::R3ActiveInstrumentation
                    }
                    _ => bot_fleet::sandbox_runtime::SandboxCapabilityTier::R1ReadOnlyStatic,
                };
                let command = args
                    .get("command")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let cmd_args: Vec<String> = args
                    .get("args")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default();
                let workspace_ro_path = args
                    .get("workspaceRoPath")
                    .and_then(Value::as_str)
                    .map(PathBuf::from);
                let timeout_ms = args.get("timeoutMs").and_then(Value::as_u64).unwrap_or(0);
                let profile = bot_fleet::sandbox_runtime::SandboxRuntimeProfile {
                    tier,
                    workspace_ro_path,
                    timeout_ms,
                    ..Default::default()
                };
                let runner = bot_fleet::sandbox_runtime::SandboxRuntimeRunner::new();
                let exec_res = match tokio::runtime::Handle::try_current() {
                    Ok(handle) => tokio::task::block_in_place(|| {
                        handle.block_on(runner.execute(&profile, &command, &cmd_args, None))
                    }),
                    Err(_) => {
                        let rt = tokio::runtime::Builder::new_current_thread()
                            .enable_all()
                            .build()
                            .map_err(|e| {
                                self_err("SANDBOX_RUNTIME", &format!("tokio init: {e}"))
                            })?;
                        rt.block_on(runner.execute(&profile, &command, &cmd_args, None))
                    }
                };
                match exec_res {
                    Ok(raw) => {
                        let unified = super::rea_bridge::to_rea_bridge_receipt(&raw);
                        Ok((
                            json!({
                                "receipt": unified,
                                "stdout": raw.stdout,
                                "stderr": raw.stderr,
                            }),
                            "Executed command in isolated sandbox runtime".to_string(),
                            Vec::new(),
                        ))
                    }
                    Err(err) => Err(self_err(err.code(), &err.to_string())),
                }
            }
            other => Err(self_err(
                "UNSUPPORTED_BACKEND_TOOL",
                &format!("Backend does not handle tool '{other}'"),
            )),
        }
    }

    fn list_extra_resources(&self) -> Vec<Value> {
        let mut out = Vec::new();
        if let Some(repo_root) = self.resolve_lessons_repo_root() {
            for l in discover_design_lessons(&repo_root) {
                out.push(json!({
                    "uri": format!("cowok://design-craft/lessons/{}", l.slug),
                    "name": format!("Lesson: {}", l.title),
                    "mimeType": "text/markdown",
                }));
            }
        }
        out
    }

    fn read_extra_resource(&self, uri: &str) -> Option<(String, String)> {
        if let Some(slug) = uri.strip_prefix("cowok://design-craft/lessons/") {
            if let Some(repo_root) = self.resolve_lessons_repo_root() {
                if let Ok((_meta, body)) = read_design_lesson_by_slug(&repo_root, slug) {
                    return Some(("text/markdown".to_string(), body));
                }
            }
        }
        None
    }
}

fn self_err(code: &str, message: &str) -> SelfHealingToolError {
    SelfHealingToolError {
        code: code.to_string(),
        message: message.to_string(),
        recovery_hint: "Call cowok_project_context or cowok_discover first to confirm valid project & parameters.".to_string(),
        valid_examples: vec![
            json!({ "name": "cowok_discover", "arguments": { "query": "userflow" } }),
            json!({ "name": "cowok_project_context", "arguments": {} }),
        ],
        workbench_deep_link: None,
        failed_step: None,
        rolled_back_steps: None,
    }
}

fn edge_would_create_cycle(
    adj: &std::collections::HashMap<String, Vec<String>>,
    src: &str,
    dst: &str,
) -> bool {
    if src == dst {
        return true;
    }
    let mut visited: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut stack: Vec<&str> = vec![dst];
    while let Some(cur) = stack.pop() {
        if cur == src {
            return true;
        }
        if !visited.insert(cur) {
            continue;
        }
        if let Some(nexts) = adj.get(cur) {
            for nxt in nexts {
                if !visited.contains(nxt.as_str()) {
                    stack.push(nxt.as_str());
                }
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use mcp_gateway::McpWorkspaceBackend;
    use spec_registry::{SqlitePool, SqliteWalConfig};
    use tempfile::tempdir;

    #[test]
    fn p0_a3_authorize_capability_uses_args_workspace_before_default_and_blocks_cross_tenant() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design/p0-a3.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let cap_id = mcp_gateway::catalog::required_capability_for_mcp_tool("cowok_screen_studio")
            .expect("cowok_screen_studio has required capability");

        {
            let conn = reg.pool().connection().expect("conn");
            for (pid, tenant, slug) in [
                ("proj-open", "tenant-a", "proj-open"),
                ("proj-locked", "tenant-a", "proj-locked"),
                ("proj-foreign", "tenant-b", "proj-foreign"),
            ] {
                let ws_root = dir.path().join(pid);
                std::fs::create_dir_all(&ws_root).expect("mkdir ws_root");
                conn.execute(
                    "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?3, ?4, '', 'ACTIVE', ?5, ?5)",
                    params![pid, tenant, slug, ws_root.to_string_lossy().as_ref(), now_ms],
                )
                .expect("insert project");
            }
            conn.execute(
                "INSERT INTO effective_plugin_states (id, tenant_id, workspace_id, plugin_id, source_kind, enabled, quarantined, min_license_tier, min_workspace_role, updated_by, updated_at)
                 VALUES (?1, 'tenant-a', 'proj-locked', ?2, 'DEFAULT_BUILTIN', 0, 0, 'FREE', 'EDITOR', 'test', ?3)",
                params![Uuid::new_v4().to_string(), cap_id, now_ms],
            )
            .expect("disable cap on proj-locked");
        }

        let backend = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            dir.path(),
            "tenant-a",
            Some("proj-open".to_string()),
            "editor",
            true,
        );

        // Default open workspace succeeds
        assert!(backend
            .authorize_capability("cowok_screen_studio", &json!({}))
            .is_ok());

        // Passing locked workspace in args must NOT fall back to proj-open
        let locked_err = backend
            .authorize_capability(
                "cowok_screen_studio",
                &json!({ "workspace_id": "proj-locked" }),
            )
            .expect_err("args workspace_id must enforce proj-locked policy");
        assert_eq!(locked_err.code, "CAPABILITY_FORBIDDEN");

        // Passing foreign tenant's project_id/project in args must be rejected
        for key in ["project_id", "project"] {
            let foreign_err = backend
                .authorize_capability("cowok_screen_studio", &json!({ key: "proj-foreign" }))
                .expect_err("foreign tenant project in args must be denied");
            assert_eq!(foreign_err.code, "CAPABILITY_FORBIDDEN");
        }

        // Round 3 #1: unknown/permissive workspace_id MUST NOT shadow quarantined args.project
        let shadow_unknown = backend
            .authorize_capability(
                "cowok_screen_studio",
                &json!({ "workspace_id": "unknown-ws", "project": "proj-locked" }),
            )
            .expect_err("unknown workspace_id + locked project must fail closed");
        assert_eq!(shadow_unknown.code, "CAPABILITY_FORBIDDEN");

        let shadow_permissive = backend
            .authorize_capability(
                "cowok_screen_studio",
                &json!({ "workspace_id": "proj-open", "project": "proj-locked" }),
            )
            .expect_err("permissive workspace_id + locked project must fail closed");
        assert_eq!(shadow_permissive.code, "CAPABILITY_FORBIDDEN");

        let unknown_only = backend
            .authorize_capability(
                "cowok_screen_studio",
                &json!({ "workspace_id": "unknown-ws" }),
            )
            .expect_err("unknown explicit workspace_id must not fall back to default");
        assert_eq!(unknown_only.code, "CAPABILITY_FORBIDDEN");

        let project_only_locked = backend
            .authorize_capability("cowok_screen_studio", &json!({ "project": "proj-locked" }))
            .expect_err("locked project in args.project must fail closed");
        assert_eq!(project_only_locked.code, "CAPABILITY_FORBIDDEN");

        // Round 4 [P1]: implicit newest ACTIVE project fallback when default_project is None/placeholder and args omits scope
        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = 'proj-locked' AND tenant_id = 'tenant-a'",
                params![now_ms + 10_000],
            )
            .expect("bump proj-locked updated_at");
        }
        for placeholder_default in [None, Some("default-workbench".to_string())] {
            let implicit_backend = SqliteMcpWorkspaceBackend::new(
                Arc::clone(&reg),
                dir.path(),
                "tenant-a",
                placeholder_default,
                "editor",
                true,
            );
            let implicit_err = implicit_backend
                .authorize_capability("cowok_screen_studio", &json!({}))
                .expect_err(
                    "implicit newest ACTIVE project fallback must enforce proj-locked policy",
                );
            assert_eq!(implicit_err.code, "CAPABILITY_FORBIDDEN");
        }
    }

    #[test]
    fn p0_a4_slug_validation_and_recipe_jail_reject_traversal_and_symlinks() {
        let dir = tempdir().expect("tempdir");
        let craft_root = dir.path().join("packages/design-craft");
        let recipes_dir = craft_root.join("references/landing-motion-recipes");
        std::fs::create_dir_all(&recipes_dir).expect("mkdir recipes");
        std::fs::write(
            recipes_dir.join("hero-reveal.md"),
            "# Hero Reveal\nMotion recipe",
        )
        .unwrap();
        std::fs::write(craft_root.join("secret.md"), "TOP_SECRET").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(
            craft_root.join("secret.md"),
            recipes_dir.join("evil-link.md"),
        )
        .expect("symlink");

        // Valid slug loads recipe
        let ok = read_jailed_recipe_markdown(&craft_root, "hero-reveal")
            .expect("valid slug must not error")
            .expect("recipe exists");
        assert!(ok.contains("Hero Reveal"));

        // Invalid/traversal slugs rejected
        let long_slug = "a".repeat(65);
        for bad in [
            "",
            "../secret",
            "a/b",
            "a\\b",
            "-leading",
            "HeroReveal",
            &long_slug,
        ] {
            assert!(!is_valid_craft_slug(bad), "slug '{bad}' must be rejected");
            let err = read_jailed_recipe_markdown(&craft_root, bad)
                .expect_err("invalid slug must fail closed");
            assert_eq!(err.code, "INVALID_SLUG");
        }

        // Symlink inside recipes dir pointing outside must be rejected
        #[cfg(unix)]
        {
            let err = read_jailed_recipe_markdown(&craft_root, "evil-link")
                .expect_err("symlink recipe must be rejected");
            assert_eq!(err.code, "PATH_TRAVERSAL_DENIED");
        }
    }

    #[test]
    fn edge_would_create_cycle_detects_direct_and_transitive_back_edges() {
        let mut adj: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();
        adj.insert("n1".to_string(), vec!["n2".to_string()]);
        adj.insert("n2".to_string(), vec!["n3".to_string()]);

        assert!(!edge_would_create_cycle(&adj, "n3", "n4"));
        assert!(edge_would_create_cycle(&adj, "n3", "n1"));
        assert!(edge_would_create_cycle(&adj, "n2", "n2"));
    }

    #[test]
    fn userflow_feature_groups_replace_existing_and_batch_upsert_screens() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design/wave1-flow.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let ws_root = dir.path().join("proj-wave1");
        std::fs::create_dir_all(&ws_root).expect("mkdir ws_root");

        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-w1', 'tenant-w1', 'proj-w1', 'Video Studio', ?1, '', 'ACTIVE', ?2, ?2)",
                params![ws_root.to_string_lossy().as_ref(), now_ms],
            )
            .expect("insert project");
        }

        let backend = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            dir.path(),
            "tenant-w1",
            Some("proj-w1".to_string()),
            "editor",
            true,
        );

        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "nodes": [{ "screenKey": "old-stale", "title": "Old", "routePath": "/old" }]
                }),
                None,
            )
            .expect("initial upsert");

        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "replaceExisting": true,
                    "nodes": [
                        { "screenKey": "studio-workspace", "title": "Studio", "featureGroup": "studio-core", "routePath": "/studio" },
                        { "screenKey": "settings-keys", "title": "API Keys", "featureGroup": "settings", "routePath": "/settings/keys" }
                    ],
                    "edges": [
                        { "source": "studio-workspace", "target": "settings-keys", "triggerEvent": "onClick" }
                    ]
                }),
                None,
            )
            .expect("replaceExisting upsert");

        let get_out = backend
            .call_tool("cowok_userflow_graph", &json!({ "action": "get" }), None)
            .expect("get userflow");
        let nodes = get_out.0["nodes"].as_array().expect("nodes array");
        assert_eq!(
            nodes.len(),
            2,
            "old-stale node must be cleared by replaceExisting"
        );
        let studio = nodes
            .iter()
            .find(|n| n["screenKey"] == "studio-workspace")
            .expect("studio");
        assert_eq!(studio["featureGroup"], "studio-core");
        assert_eq!(studio["portalId"], "studio-core");

        let batch_out = backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "batch_upsert_screens",
                    "screens": [
                        { "nodeId": "studio-workspace", "html": "<!DOCTYPE html><html><body><main>Studio 35/65</main></body></html>" },
                        { "nodeId": "settings-keys", "html": "<!DOCTYPE html><html><body><main>BYOK Keys</main></body></html>" }
                    ]
                }),
                None,
            )
            .expect("batch upsert screens");
        assert_eq!(batch_out.0["savedCount"], 2);
        assert_eq!(batch_out.2.len(), 2);
    }

    #[test]
    fn userflow_graph_rejects_cross_tenant_or_cross_portal_node_id_hijack() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design/f1-ownership.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let ws_a = dir.path().join("proj-a");
        let ws_b = dir.path().join("proj-b");
        std::fs::create_dir_all(&ws_a).expect("mkdir ws_a");
        std::fs::create_dir_all(&ws_b).expect("mkdir ws_b");

        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-a', 'tenant-a', 'proj-a', 'Victim App', ?1, '', 'ACTIVE', ?2, ?2)",
                params![ws_a.to_string_lossy().as_ref(), now_ms],
            )
            .expect("insert proj-a");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-b', 'tenant-b', 'proj-b', 'Attacker App', ?1, '', 'ACTIVE', ?2, ?2)",
                params![ws_b.to_string_lossy().as_ref(), now_ms],
            )
            .expect("insert proj-b");
        }

        let victim = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            dir.path(),
            "tenant-a",
            Some("proj-a".to_string()),
            "editor",
            true,
        );
        let attacker = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            dir.path(),
            "tenant-b",
            Some("proj-b".to_string()),
            "editor",
            true,
        );

        victim
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "creator-studio",
                    "nodes": [{
                        "id": "11111111-1111-4111-8111-111111111111",
                        "screenKey": "home",
                        "title": "Victim Original",
                        "routePath": "/home"
                    }]
                }),
                None,
            )
            .expect("victim seed");

        // Cross-tenant attempt using same node UUID must fail closed
        let cross_tenant_err = attacker
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "creator-studio",
                    "nodes": [{
                        "id": "11111111-1111-4111-8111-111111111111",
                        "screenKey": "pwned",
                        "title": "Attacker Hijack"
                    }]
                }),
                None,
            )
            .expect_err("cross-tenant UUID reuse must fail");
        assert_eq!(
            cross_tenant_err.code, "OWNERSHIP_OR_PORTAL_CONFLICT",
            "unexpected err: {} - {}",
            cross_tenant_err.code, cross_tenant_err.message
        );

        // Same-tenant cross-portal attempt using same node UUID must fail closed
        let cross_portal_err = victim
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "admin-ops",
                    "nodes": [{
                        "id": "11111111-1111-4111-8111-111111111111",
                        "screenKey": "admin-home",
                        "title": "Cross Portal Hijack"
                    }]
                }),
                None,
            )
            .expect_err("cross-portal UUID reuse must fail");
        assert_eq!(
            cross_portal_err.code, "OWNERSHIP_OR_PORTAL_CONFLICT",
            "unexpected err: {} - {}",
            cross_portal_err.code, cross_portal_err.message
        );

        // Victim node remains intact
        let snap = victim
            .call_tool(
                "cowok_userflow_graph",
                &json!({ "action": "get", "portalKey": "creator-studio" }),
                None,
            )
            .expect("get victim graph");
        assert_eq!(snap.0["nodes"][0]["title"], "Victim Original");
    }

    #[test]
    fn screen_studio_isolates_same_screen_key_across_portals() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design/f8-screen-isolation.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let ws = dir.path().join("proj-f8");
        std::fs::create_dir_all(&ws).expect("mkdir ws");

        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-f8', 'tenant-f8', 'proj-f8', 'Portal Studio', ?1, '', 'ACTIVE', ?2, ?2)",
                params![ws.to_string_lossy().as_ref(), now_ms],
            )
            .expect("insert proj-f8");
        }

        let backend = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            dir.path(),
            "tenant-f8",
            Some("proj-f8".to_string()),
            "editor",
            true,
        );

        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "creator-studio",
                    "nodes": [{ "screenKey": "settings", "title": "Creator Settings", "routePath": "/settings" }]
                }),
                None,
            )
            .expect("seed creator portal");
        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "admin-ops",
                    "nodes": [{ "screenKey": "settings", "title": "Admin Settings", "routePath": "/admin/settings" }]
                }),
                None,
            )
            .expect("seed admin portal");

        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "creator-studio",
                    "nodeId": "settings",
                    "html": "<!DOCTYPE html><html><body><main>CREATOR_HTML_ONLY</main></body></html>"
                }),
                None,
            )
            .expect("upsert creator settings html");

        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "batch_upsert_screens",
                    "portalKey": "admin-ops",
                    "screens": [{
                        "nodeId": "settings",
                        "html": "<!DOCTYPE html><html><body><main>ADMIN_HTML_ONLY</main></body></html>"
                    }]
                }),
                None,
            )
            .expect("batch upsert admin settings html");

        let creator_get = backend
            .call_tool(
                "cowok_screen_studio",
                &json!({ "action": "get", "portalKey": "creator-studio", "nodeId": "settings" }),
                None,
            )
            .expect("get creator html");
        assert!(creator_get.0["html"]
            .as_str()
            .unwrap_or("")
            .contains("CREATOR_HTML_ONLY"));

        let admin_get = backend
            .call_tool(
                "cowok_screen_studio",
                &json!({ "action": "get", "portalKey": "admin-ops", "nodeId": "settings" }),
                None,
            )
            .expect("get admin html");
        assert!(admin_get.0["html"]
            .as_str()
            .unwrap_or("")
            .contains("ADMIN_HTML_ONLY"));

        // Round 3 Finding #2: cowok_qc_audit honors portalKey isolation
        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "creator-studio",
                    "nodeId": "qc-target",
                    "html": "<!DOCTYPE html><html><head><style>:root{--bg-canvas:#ffffff;--bg-surface:#f7f5f0;--text-primary:#111827;--text-secondary:#475569;--action-primary:#2563eb;}*{box-sizing:border-box;}main{display:flex;flex-wrap:wrap;background:var(--bg-canvas);color:var(--text-primary);}</style></head><body><main><section style=\"background:var(--bg-surface)\"><button data-cowok-tab='default'>Creator Action</button></section></main></body></html>"
                }),
                None,
            )
            .expect("seed creator qc-target");
        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "admin-ops",
                    "nodeId": "qc-target",
                    "html": "<!DOCTYPE html><html><body><div style='color:#000;background:#fff'><main><h1>Admin Incomplete Tokens</h1></main></div></body></html>"
                }),
                None,
            )
            .expect("seed admin qc-target with non-compliant tokens");
        let qc_creator = backend
            .call_tool(
                "cowok_qc_audit",
                &json!({ "portalKey": "creator-studio", "nodeId": "qc-target" }),
                None,
            )
            .expect("qc creator");
        assert_eq!(qc_creator.0["verdict"], "PASS");
        let qc_admin = backend
            .call_tool(
                "cowok_qc_audit",
                &json!({ "portalKey": "admin-ops", "nodeId": "qc-target" }),
                None,
            )
            .expect("qc admin");
        assert_eq!(qc_admin.0["verdict"], "FAIL");

        // Round 3 Finding #3: LIKE '_' escaping & case-insensitive portalKey
        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "a1b",
                    "nodeId": "secret",
                    "html": "<!DOCTYPE html><html><body><main>A1B</main></body></html>"
                }),
                None,
            )
            .expect("seed a1b screen");
        backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "A_B",
                    "nodeId": "underscore",
                    "html": "<!DOCTYPE html><html><body><main>A_B</main></body></html>"
                }),
                None,
            )
            .expect("seed a_b screen via mixed case");
        let list_ab = backend
            .call_tool(
                "cowok_screen_studio",
                &json!({ "action": "list", "portalKey": "a_b" }),
                None,
            )
            .expect("list a_b");
        let listed_ids: Vec<&str> = list_ab.0["screens"]
            .as_array()
            .expect("screens arr")
            .iter()
            .filter_map(|s| s["screenId"].as_str())
            .collect();
        assert_eq!(
            listed_ids,
            vec!["underscore"],
            "a_b list must not wildcard-match a1b"
        );

        let write_all_err = backend
            .call_tool(
                "cowok_screen_studio",
                &json!({
                    "action": "upsert_screen",
                    "portalKey": "ALL",
                    "nodeId": "x",
                    "html": "<!DOCTYPE html><html><body><main>X</main></body></html>"
                }),
                None,
            )
            .expect_err("ALL must fail on write");
        assert_eq!(write_all_err.code, "INVALID_PORTAL_KEY");

        // Round 3 Finding #8: repeated cowok_userflow_graph upsert preserves edge UUID & bumps version
        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "creator-studio",
                    "nodes": [
                        { "screenKey": "a", "title": "A" },
                        { "screenKey": "b", "title": "B" }
                    ],
                    "edges": [{ "source": "a", "target": "b", "triggerEvent": "onClick" }]
                }),
                None,
            )
            .expect("upsert edge 1");
        let (eid1, ver1): (String, i64) = reg
            .pool()
            .connection()
            .expect("conn")
            .query_row(
                "SELECT id, version FROM flow_edges WHERE project_id = 'proj-f8' AND trigger_event = 'onClick' LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("read edge 1");
        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "creator-studio",
                    "nodes": [
                        { "screenKey": "a", "title": "A" },
                        { "screenKey": "b", "title": "B" }
                    ],
                    "edges": [{ "source": "a", "target": "b", "triggerEvent": "onClick", "guardCondition": "ready" }]
                }),
                None,
            )
            .expect("upsert edge 2");
        let (eid2, ver2): (String, i64) = reg
            .pool()
            .connection()
            .expect("conn")
            .query_row(
                "SELECT id, version FROM flow_edges WHERE project_id = 'proj-f8' AND trigger_event = 'onClick' LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("read edge 2");
        assert_eq!(
            eid1, eid2,
            "edge UUID must persist across ON CONFLICT DO UPDATE"
        );
        assert_eq!(ver2, ver1 + 1);
    }

    #[test]
    fn cowok_export_and_specs_persists_specs_and_removes_64_node_blueprint_cap() {
        let tmp = tempdir().expect("tempdir");
        let db_path = tmp.path().join(".cowok-design/spec-persist-test.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let ws_root = tmp.path().join("proj-spec-1");
        std::fs::create_dir_all(&ws_root).expect("mkdir ws_root");
        let ws_root = std::fs::canonicalize(&ws_root).expect("canonicalize ws_root");
        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES (?1, 'local-default', 'spec-persist-test', 'Spec Persist QA', ?2, 'Initial brief', 'ACTIVE', ?3, ?3)",
                params!["proj-spec-1", ws_root.to_string_lossy().as_ref(), now_ms],
            )
            .expect("seed project");
        }
        let backend = SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            tmp.path(),
            "local-default",
            Some("proj-spec-1".to_string()),
            "editor",
            true,
        );

        let batch_nodes: Vec<serde_json::Value> = (1..=75)
            .map(|idx| {
                json!({
                    "screenKey": format!("screen-{idx:02}"),
                    "title": format!("Screen {idx}"),
                    "nodeType": "screen",
                    "routePath": format!("/s/{idx}")
                })
            })
            .collect();
        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({ "action": "upsert", "portalKey": "creator-portal", "nodes": &batch_nodes[..40], "edges": [] }),
                None,
            )
            .expect("upsert 40 nodes");
        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({ "action": "upsert", "portalKey": "admin-portal", "nodes": &batch_nodes[40..], "edges": [] }),
                None,
            )
            .expect("upsert 35 nodes");

        let conn = reg.pool().connection().expect("conn");
        let synthesized_bp = super::super::cognitive_studio::synthesize_project_hidden_spec(
            &conn,
            "local-default",
            "proj-spec-1",
            "03_UX_FLOW",
            "03 · UX Flow & Navigation",
        );
        assert!(synthesized_bp.contains("### Portal: `creator-portal` (40 nodes)"));
        assert!(synthesized_bp.contains("### Portal: `admin-portal` (35 nodes)"));
        assert!(synthesized_bp.contains("`screen-75`"));
        drop(conn);

        let res = backend
            .call_tool(
                "cowok_export_and_specs",
                &json!({
                    "action": "batch_upsert_specs",
                    "specs": [
                        { "specKey": "PROJECT_CONTEXT.md", "contentMarkdown": "# 01 · Product Context\nMulti-brand SaaS Studio approved." },
                        { "specKey": "BLUEPRINT.md", "contentMarkdown": "# 03 · Blueprint\nAll 3 portals synced cleanly." }
                    ]
                }),
                None,
            )
            .expect("batch_upsert_specs");
        assert_eq!(res.0["updatedCount"], 2);
        assert_eq!(res.2.len(), 1);
        assert_eq!(res.2[0]["type"], "SPECS_UPDATED");
        assert!(ws_root
            .join(".cowok-design/specs/01_PRODUCT_BRIEF.md")
            .is_file());
        assert!(ws_root.join(".cowok-design/specs/03_UX_FLOW.md").is_file());

        let write_alias = backend
            .call_tool(
                "cowok_write_spec",
                &json!({
                    "specKey": "SURFACE_SPECS.md",
                    "contentMarkdown": "# 05 · Surface Specs\nScreen matrix ready."
                }),
                None,
            )
            .expect("cowok_write_spec alias");
        assert_eq!(write_alias.0["updatedSpecs"][0]["revision"], 1);
        assert_eq!(
            write_alias.0["updatedSpecs"][0]["specKey"],
            "05_SCREEN_SPECS"
        );
    }

    #[test]
    fn mcp_gateway_export_and_specs_policy_aliases_and_batch_atomicity() {
        use mcp_gateway::{ActorKind, JsonRpcRequest, McpGatewayEngine, ERR_TOOL_DISABLED};

        let tmp = tempdir().expect("tempdir");
        let db_path = tmp.path().join(".cowok-design/policy-atomicity.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let now_ms = Utc::now().timestamp_millis();
        let ws_root = tmp.path().join("proj-atomic");
        std::fs::create_dir_all(&ws_root).expect("mkdir ws_root");
        let ws_root = std::fs::canonicalize(&ws_root).expect("canonicalize ws_root");

        {
            let conn = reg.pool().connection().expect("conn");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-atomic', 'local-default', 'proj-atomic', 'Policy Atomicity', ?1, '', 'ACTIVE', ?2, ?2)",
                params![ws_root.to_string_lossy().as_ref(), now_ms],
            )
            .expect("seed project");
            conn.execute(
                "INSERT INTO mcp_tool_policies (tenant_id, tool_name, permission_tier, enabled, mcp_callable, updated_at)
                 VALUES ('local-default', 'cowok_export_and_specs', 'REVISE_PROPOSE', 0, 1, ?1)",
                params![now_ms],
            )
            .expect("disable cowok_export_and_specs in mcp_tool_policies");
        }

        // (a) Default policy tier is RevisePropose and readOnlyHint == false
        let policies = default_tool_policies();
        let export_pol = policies
            .iter()
            .find(|p| p.tool_name == "cowok_export_and_specs")
            .expect("cowok_export_and_specs default policy");
        assert_eq!(export_pol.permission_tier, PermissionTier::RevisePropose);
        let ann =
            mcp_gateway::tool_annotations("cowok_export_and_specs", export_pol.permission_tier);
        assert_eq!(ann["readOnlyHint"], json!(false));
        assert_eq!(ann["idempotentHint"], json!(false));

        // (b) Disabling cowok_export_and_specs in mcp_tool_policies blocks both canonical & aliases
        let backend = Arc::new(SqliteMcpWorkspaceBackend::new(
            Arc::clone(&reg),
            tmp.path(),
            "local-default",
            Some("proj-atomic".to_string()),
            "editor",
            true,
        ));
        let backend_dyn: Arc<dyn McpWorkspaceBackend> =
            Arc::clone(&backend) as Arc<dyn McpWorkspaceBackend>;
        let engine = McpGatewayEngine::with_backend("proj-atomic", backend_dyn);
        {
            let conn = reg.pool().connection().expect("conn");
            let mut db_policies = Vec::new();
            let mut stmt = conn
                .prepare(
                    "SELECT tool_name, permission_tier, enabled, mcp_callable, updated_at
                     FROM mcp_tool_policies WHERE tenant_id = 'local-default'",
                )
                .expect("prepare policies");
            let rows = stmt
                .query_map([], |r| {
                    let tname: String = r.get(0)?;
                    let tier_s: String = r.get(1)?;
                    Ok(mcp_gateway::ToolPolicyRecord {
                        tool_name: tname,
                        permission_tier: PermissionTier::parse(&tier_s)
                            .unwrap_or(PermissionTier::RevisePropose),
                        enabled: r.get::<_, i64>(2)? != 0,
                        mcp_callable: r.get::<_, i64>(3)? != 0,
                        description: String::new(),
                        updated_at: r.get(4)?,
                    })
                })
                .expect("query policies");
            for row in rows.flatten() {
                db_policies.push(row);
            }
            engine.sync_tool_policies(&db_policies);
        }

        for tool_name in [
            "cowok_export_and_specs",
            "cowok_write_spec",
            "cowok_spec_store",
        ] {
            let outcome = engine.dispatch(
                JsonRpcRequest {
                    jsonrpc: "2.0".to_string(),
                    id: Some(json!(1)),
                    method: "tools/call".to_string(),
                    params: Some(json!({
                        "name": tool_name,
                        "arguments": {
                            "specKey": "PROJECT_CONTEXT.md",
                            "contentMarkdown": "# Should Be Blocked"
                        }
                    })),
                },
                ActorKind::McpClient,
            );
            assert_eq!(
                outcome.jsonrpc_code,
                Some(ERR_TOOL_DISABLED),
                "{tool_name} must be blocked when cowok_export_and_specs is disabled"
            );
        }

        // (c) Batch atomicity: if item #2 fails validation, item #1 is NOT persisted in SQLite
        let err = backend
            .call_tool(
                "cowok_export_and_specs",
                &json!({
                    "action": "batch_upsert_specs",
                    "specs": [
                        { "specKey": "PROJECT_CONTEXT.md", "contentMarkdown": "# Should Rollback" },
                        { "specKey": "UNKNOWN_SPEC_KEY", "contentMarkdown": "# Bad Key" }
                    ]
                }),
                None,
            )
            .expect_err("invalid item #2 must reject entire batch");
        assert_eq!(err.code, "SPEC_WRITE_REJECTED");

        let empty_err = backend
            .call_tool(
                "cowok_export_and_specs",
                &json!({
                    "action": "batch_upsert_specs",
                    "specs": [
                        { "specKey": "PROJECT_CONTEXT.md", "contentMarkdown": "# Should Rollback" },
                        { "specKey": "BLUEPRINT.md", "contentMarkdown": "   " }
                    ]
                }),
                None,
            )
            .expect_err("whitespace item #2 must reject entire batch");
        assert_eq!(empty_err.code, "SPEC_WRITE_REJECTED");

        let conn = reg.pool().connection().expect("conn");
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM hidden_spec_documents WHERE tenant_id = 'local-default' AND project_id = 'proj-atomic'",
                [],
                |r| r.get(0),
            )
            .expect("count hidden_spec_documents");
        assert_eq!(count, 0, "item #1 must NOT be persisted when item #2 fails");
        assert!(!ws_root
            .join(".cowok-design/specs/01_PRODUCT_BRIEF.md")
            .exists());
    }
}
