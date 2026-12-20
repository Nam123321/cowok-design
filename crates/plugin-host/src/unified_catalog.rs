//! Zero-Hardcode `UnifiedSkillCatalog` discovering and isolating skills across 4 sources:
//! 1. `packages/host-skills/` (`host_skills`)
//! 2. `packages/design-craft/` / `mount_default_design_craft_plugin()` (`design_craft`)
//! 3. `packages/builtin-skills/upstream-skills/` (`upstream_verbatim` — read-only MIT/Apache)
//! 4. SQLite `skill_plugins (lifecycle_state = 'ACTIVE')` + approved `knowledge_cards` (`sqlite_plugin`, `learn_card`)
//!
//! Enforces `O_NOFOLLOW`, canonical path-jail containment, per-plugin fault isolation,
//! deterministic `catalog_sha256` / `tier1_index_sha256`, Tier-3 lazy `references/*.md` loading,
//! and multilingual VI/EN BM25-style routing.

// @story 08.7
// @implements AC-01, AC-02, AC-05

use crate::default_mount::{
    mount_default_design_craft_plugin, mount_design_craft_bundle_at, probe_external_cli_peer,
    ExternalPeerProbeStatus, GovernanceTier, OptionalPeerSpec,
};
use crate::repackager::security_scanner::scan_skill_markdown_safety;
use crate::validator::{
    estimate_token_count, parse_and_validate_lesson_frontmatter,
    parse_and_validate_skill_frontmatter, strip_markdown_frontmatter,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spec_registry::locks::SsotLockError;
use spec_registry::skill_router::{
    CachePreservingSkillRouter, DynamicSkillEntry, SkillRouteCommand, SkillRouteOutcome,
};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use thiserror::Error;

#[cfg(unix)]
use std::ffi::CString;
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
#[cfg(unix)]
use std::os::unix::io::{AsRawFd, FromRawFd, OwnedFd};

pub const HOST_SKILLS_RELATIVE_DIR: &str = "packages/host-skills";
pub const CANONICAL_DESIGN_CRAFT_RELATIVE_DIR: &str = "packages/design-craft";
pub const UPSTREAM_SKILLS_RELATIVE_DIR: &str = "packages/builtin-skills/upstream-skills";
pub const MAX_TIER1_SKILL_TOKENS: usize = 100;
pub const MAX_SKILL_BYTES: usize = 256 * 1024;
const MAX_SKILL_ID_LEN: usize = 128;
const MAX_SKILL_NAME_LEN: usize = 128;
const MAX_SKILL_VERSION_LEN: usize = 32;
const MAX_SKILL_DESC_LEN: usize = 600;
const MAX_SKILL_TAGS: usize = 24;
const MAX_REFERENCE_PATHS: usize = 32;

/// 1-release compatibility alias map from legacy phase/noun skill slugs to canonical verb-first slugs.
pub const LEGACY_SKILL_ALIASES: &[(&str, &str)] = &[
    ("phase-0-intent-framing", "frame-intent"),
    ("phase-1-structural-sketch", "map-userflow"),
    ("phase-2-brand-visual-studio", "direct-brand-style"),
    ("phase-3-synthesis-polish", "craft-screen"),
    ("phase-4-verify-handoff", "verify-handoff"),
    ("user-simulation-8d", "simulate-user"),
    ("flow-state-completer", "guard-edge-cases"),
];

/// Resolves a legacy skill slug to its canonical verb-first slug, returning `(slug, was_legacy)`.
pub fn resolve_legacy_skill_alias(slug: &str) -> (&str, bool) {
    let trimmed = slug.trim();
    for &(legacy, canonical) in LEGACY_SKILL_ALIASES {
        if trimmed == legacy {
            return (canonical, true);
        }
    }
    (trimmed, false)
}

/// Host CSS-variable adapter metadata injected for `dashboard-design-upstream`.
pub const DASHBOARD_DESIGN_HOST_CSS_VARS: &[&str] = &["var(--bg-surface)", "var(--text-primary)"];

/// Wraps an upstream `dashboard-design` skill body with Cowok CSS-var host adapter instructions.
pub fn wrap_dashboard_design_with_css_var_adapter(body: &str) -> String {
    format!(
        "<!-- cowok-host-css-adapter: map surface and ink tokens to var(--bg-surface), var(--text-primary) -->\n{body}"
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillSourceBucket {
    DesignCraft,
    HostSkills,
    UpstreamVerbatim,
    SqlitePlugin,
    LearnCard,
    UserSkill,
    UserMaterial,
}

impl SkillSourceBucket {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::DesignCraft => "design_craft",
            Self::HostSkills => "host_skills",
            Self::UpstreamVerbatim => "upstream_verbatim",
            Self::SqlitePlugin => "sqlite_plugin",
            Self::LearnCard => "learn_card",
            Self::UserSkill => "user_skill",
            Self::UserMaterial => "user_material",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedSkillEntry {
    pub skill_id: String,
    pub name: String,
    pub version: String,
    pub bucket: SkillSourceBucket,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub namespace: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub host_css_vars: Vec<String>,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary_goal: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deliverable_kinds: Vec<String>,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub positive_triggers: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub anti_triggers: Vec<String>,
    pub reference_paths: Vec<String>,
    pub tier1_token_estimate: usize,
    pub content_sha256: String,
    #[serde(skip)]
    pub source_root: Option<PathBuf>,
    #[serde(skip)]
    pub skill_md_rel_path: Option<String>,
    #[serde(skip)]
    pub inline_body: Option<String>,
}

fn default_local_jit_kind() -> String {
    "local-jit-pack".to_string()
}

fn default_skill_entry() -> String {
    "SKILL.md".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalJitPackManifest {
    pub id: String,
    #[serde(default = "default_local_jit_kind")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governance_tier: Option<GovernanceTier>,
    pub version: String,
    pub title: String,
    pub description: String,
    #[serde(default = "default_skill_entry")]
    pub skill_entry: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_binary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version_pin: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub healthcheck_args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_label: Option<String>,
    #[serde(default)]
    pub triggers: Vec<String>,
    #[serde(default)]
    pub negative_keywords: Vec<String>,
    #[serde(default)]
    pub default_opt_in: bool,
    #[serde(default)]
    pub reference_paths: Vec<String>,
}

impl OptionalJitPackManifest {
    pub fn resolved_governance_tier(&self) -> GovernanceTier {
        if let Some(tier) = self.governance_tier {
            return tier;
        }
        match self.kind.as_str() {
            "external-cli-peer" => GovernanceTier::ExternalCliPeer,
            "opt-in-specialist" => GovernanceTier::OptInSpecialist,
            "local-jit-pack" if self.id == "sceneview-web" => GovernanceTier::OptInSpecialist,
            _ => GovernanceTier::CoreForgeAbsorbed,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalPeerCatalogMeta {
    pub pack_id: String,
    pub kind: String,
    pub governance_tier: GovernanceTier,
    pub active: bool,
    pub jit_injected: bool,
    #[serde(default)]
    pub default_opt_in: bool,
    #[serde(default)]
    pub opt_in_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_binary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version_pin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peer_status: Option<ExternalPeerProbeStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purpose: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub triggers: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub negative_keywords: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jit_token_estimate: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub host_css_vars: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JitPackEvaluation {
    pub pack_id: String,
    pub active: bool,
    pub jit_injected: bool,
    pub matched_triggers: Vec<String>,
    pub blocked_by_negative_keywords: Vec<String>,
    pub token_estimate: usize,
    pub reference_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedSkillCatalogSnapshot {
    pub catalog_sha256: String,
    pub tier1_index_sha256: String,
    pub total_skills: usize,
    pub bucket_counts: BTreeMap<SkillSourceBucket, usize>,
    pub skills: Vec<UnifiedSkillEntry>,
    pub warnings: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub optional_peers: Vec<OptionalPeerCatalogMeta>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillMatchResult {
    pub skill_id: String,
    pub bucket: SkillSourceBucket,
    pub score: f64,
    pub matched_terms: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignLessonSummary {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub summary: String,
    pub stage_affinity: String,
    pub token_cost_estimate: usize,
    pub user_guide_visible: bool,
    pub rel_path: String,
    pub path: String,
}

fn parse_design_lesson_summary(slug: &str, fname: &str, raw_text: &str) -> DesignLessonSummary {
    let body = strip_markdown_frontmatter(raw_text);
    let title = body
        .lines()
        .find(|l| l.trim_start().starts_with('#'))
        .map(|l| l.trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| slug.to_string());
    let rel_path = format!("lessons/{fname}");

    if let Ok(fm) = parse_and_validate_lesson_frontmatter(raw_text) {
        return DesignLessonSummary {
            id: fm.name,
            slug: slug.to_string(),
            title,
            description: fm.description.clone(),
            summary: fm.description,
            stage_affinity: fm.stage_affinity,
            token_cost_estimate: fm.token_cost_estimate,
            user_guide_visible: fm.user_guide_visible,
            rel_path: rel_path.clone(),
            path: rel_path,
        };
    }

    let fallback_desc: String = body
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .unwrap_or(&title)
        .chars()
        .take(160)
        .collect();
    let token_cost_estimate = estimate_token_count(body);
    DesignLessonSummary {
        id: slug.to_string(),
        slug: slug.to_string(),
        title,
        description: fallback_desc.clone(),
        summary: fallback_desc,
        stage_affinity: "all".to_string(),
        token_cost_estimate,
        user_guide_visible: true,
        rel_path: rel_path.clone(),
        path: rel_path,
    }
}

pub fn discover_design_lessons(repo_root: &Path) -> Vec<DesignLessonSummary> {
    let base_candidates = [
        repo_root
            .join(CANONICAL_DESIGN_CRAFT_RELATIVE_DIR)
            .join("lessons"),
        repo_root
            .join(crate::default_mount::DESIGN_CRAFT_RELATIVE_DIR)
            .join("lessons"),
    ];
    for dir in base_candidates {
        let Ok(meta) = std::fs::symlink_metadata(&dir) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            continue;
        }
        let Ok(canon_dir) = std::fs::canonicalize(&dir) else {
            continue;
        };
        let Ok(read_dir) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut out = Vec::new();
        for entry in read_dir.flatten() {
            let p = entry.path();
            let Ok(m) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            if m.file_type().is_symlink() || !m.is_file() {
                continue;
            }
            #[cfg(unix)]
            if m.nlink() != 1 {
                continue;
            }
            if p.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let Ok(cp) = std::fs::canonicalize(&p) else {
                continue;
            };
            if !cp.starts_with(&canon_dir) {
                continue;
            }
            let Some(fname) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let slug = fname.strip_suffix(".md").unwrap_or(fname).to_string();
            let summary = match read_confined_file_nofollow_bounded(&dir, fname) {
                Ok(txt) => parse_design_lesson_summary(&slug, fname, &txt),
                Err(_) => parse_design_lesson_summary(&slug, fname, ""),
            };
            out.push(summary);
        }
        out.sort_by(|a, b| a.slug.cmp(&b.slug));
        if !out.is_empty() {
            return out;
        }
    }
    Vec::new()
}

pub fn read_design_lesson_by_slug(
    repo_root: &Path,
    slug: &str,
) -> Result<(DesignLessonSummary, String), UnifiedCatalogError> {
    let trimmed = slug.trim().strip_suffix(".md").unwrap_or(slug.trim());
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(UnifiedCatalogError::PathTraversal(slug.to_string()));
    }
    let fname = format!("{trimmed}.md");
    for base in [
        repo_root
            .join(CANONICAL_DESIGN_CRAFT_RELATIVE_DIR)
            .join("lessons"),
        repo_root
            .join(crate::default_mount::DESIGN_CRAFT_RELATIVE_DIR)
            .join("lessons"),
    ] {
        if !base.is_dir() {
            continue;
        }
        if let Ok(content) = read_confined_file_nofollow_bounded(&base, &fname) {
            scan_skill_markdown_safety(&fname, &content).map_err(|e| {
                UnifiedCatalogError::SafetyViolation {
                    skill_id: format!("lessons/{fname}"),
                    reason: e.to_string(),
                }
            })?;
            let summary = parse_design_lesson_summary(trimmed, &fname, &content);
            let stripped_body = strip_markdown_frontmatter(&content).to_string();
            return Ok((summary, stripped_body));
        }
    }
    Err(UnifiedCatalogError::ReferenceNotFound(format!(
        "lessons/{fname}"
    )))
}

#[derive(Debug, Error)]
pub enum UnifiedCatalogError {
    #[error("skill not found in catalog: {0}")]
    SkillNotFound(String),
    #[error("symlink rejected under Zero-Trust path jail: {0}")]
    SymlinkRejected(PathBuf),
    #[error("hardlink rejected under Zero-Trust path jail (nlink != 1): {0}")]
    HardlinkRejected(PathBuf),
    #[error("skill file exceeds {max_bytes} byte ceiling: {path}")]
    FileTooLarge { path: PathBuf, max_bytes: usize },
    #[error("path traversal rejected: {0}")]
    PathTraversal(String),
    #[error("reference file not found: {0}")]
    ReferenceNotFound(String),
    #[error("skill integrity SHA-256 mismatch on reload: {skill_id}")]
    IntegrityMismatch { skill_id: String },
    #[error("skill safety check rejected '{skill_id}': {reason}")]
    SafetyViolation { skill_id: String, reason: String },
    #[error("I/O error reading {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}

#[derive(Debug, Clone)]
struct DiscoveredOptionalJitPack {
    manifest: OptionalJitPackManifest,
    local_path: String,
    pack_dir: PathBuf,
    skill_rel_path: String,
    skill_sha256: String,
    jit_token_estimate: usize,
    reference_paths: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct UnifiedSkillCatalog {
    entries: Vec<UnifiedSkillEntry>,
    warnings: Vec<String>,
    catalog_sha256: String,
    zone1_tier1_index: String,
    tier1_index_sha256: String,
    optional_peers: Vec<OptionalPeerSpec>,
    optional_packs: Vec<DiscoveredOptionalJitPack>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.trim().chars().take(max_chars).collect()
}

fn extract_safe_relative_segments(rel: &str) -> Result<Vec<String>, UnifiedCatalogError> {
    if rel.is_empty() || rel.contains('\\') || rel.starts_with('/') || rel.contains('\0') {
        return Err(UnifiedCatalogError::PathTraversal(rel.to_string()));
    }
    let mut segments = Vec::new();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg
                    .to_str()
                    .ok_or_else(|| UnifiedCatalogError::PathTraversal(rel.to_string()))?;
                if s.is_empty() || s == "." || s == ".." || s.contains('\0') {
                    return Err(UnifiedCatalogError::PathTraversal(rel.to_string()));
                }
                segments.push(s.to_string());
            }
            _ => return Err(UnifiedCatalogError::PathTraversal(rel.to_string())),
        }
    }
    if segments.is_empty() {
        return Err(UnifiedCatalogError::PathTraversal(rel.to_string()));
    }
    Ok(segments)
}

#[cfg(unix)]
fn open_dir_nofollow_root(dir: &Path) -> Result<OwnedFd, UnifiedCatalogError> {
    let meta = std::fs::symlink_metadata(dir).map_err(|source| UnifiedCatalogError::Io {
        path: dir.to_path_buf(),
        source,
    })?;
    if meta.file_type().is_symlink() {
        return Err(UnifiedCatalogError::SymlinkRejected(dir.to_path_buf()));
    }
    let c_dir = CString::new(dir.as_os_str().as_bytes())
        .map_err(|_| UnifiedCatalogError::PathTraversal(dir.display().to_string()))?;
    // SAFETY: c_dir is a valid NUL-terminated CString; O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC rejects symlinks atomically.
    let fd = unsafe {
        libc::open(
            c_dir.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        let err = std::io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ELOOP) => Err(UnifiedCatalogError::SymlinkRejected(dir.to_path_buf())),
            Some(libc::ENOENT) => Err(UnifiedCatalogError::ReferenceNotFound(
                dir.display().to_string(),
            )),
            _ => Err(UnifiedCatalogError::Io {
                path: dir.to_path_buf(),
                source: err,
            }),
        };
    }
    // SAFETY: fd is a freshly opened valid descriptor owned by OwnedFd.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

#[cfg(unix)]
fn openat_dir_nofollow(
    parent_fd: &OwnedFd,
    segment: &str,
    display_path: &Path,
) -> Result<OwnedFd, UnifiedCatalogError> {
    let c_seg = CString::new(segment.as_bytes())
        .map_err(|_| UnifiedCatalogError::PathTraversal(segment.to_string()))?;
    // SAFETY: parent_fd is a valid directory FD and c_seg is NUL-terminated; O_NOFOLLOW | O_DIRECTORY prevents TOCTOU symlink traversal.
    let fd = unsafe {
        libc::openat(
            parent_fd.as_raw_fd(),
            c_seg.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        let err = std::io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ELOOP) => Err(UnifiedCatalogError::SymlinkRejected(
                display_path.to_path_buf(),
            )),
            Some(libc::ENOENT) => Err(UnifiedCatalogError::ReferenceNotFound(
                display_path.display().to_string(),
            )),
            Some(libc::ENOTDIR) => Err(UnifiedCatalogError::ReferenceNotFound(
                display_path.display().to_string(),
            )),
            _ => Err(UnifiedCatalogError::Io {
                path: display_path.to_path_buf(),
                source: err,
            }),
        };
    }
    // SAFETY: fd is a freshly opened valid descriptor owned by OwnedFd.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

#[cfg(unix)]
fn open_confined_file_stepwise_nofollow(
    root_dir: &Path,
    rel: &str,
) -> Result<File, UnifiedCatalogError> {
    let segments = extract_safe_relative_segments(rel)?;
    let (file_name, parent_dirs) = segments
        .split_last()
        .ok_or_else(|| UnifiedCatalogError::PathTraversal(rel.to_string()))?;

    let mut dir_fd = open_dir_nofollow_root(root_dir)?;
    let mut cursor = root_dir.to_path_buf();
    for seg in parent_dirs {
        cursor.push(seg);
        dir_fd = openat_dir_nofollow(&dir_fd, seg, &cursor)?;
    }
    cursor.push(file_name);

    let c_file = CString::new(file_name.as_bytes())
        .map_err(|_| UnifiedCatalogError::PathTraversal(rel.to_string()))?;
    // SAFETY: dir_fd is an O_NOFOLLOW directory FD and c_file is NUL-terminated; O_NOFOLLOW rejects symlink target atomically.
    let fd = unsafe {
        libc::openat(
            dir_fd.as_raw_fd(),
            c_file.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        let err = std::io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ELOOP) => Err(UnifiedCatalogError::SymlinkRejected(cursor)),
            Some(libc::ENOENT) => Err(UnifiedCatalogError::ReferenceNotFound(rel.to_string())),
            _ => Err(UnifiedCatalogError::Io {
                path: cursor,
                source: err,
            }),
        };
    }
    // SAFETY: fd is a freshly opened valid descriptor owned by File.
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[cfg(not(unix))]
fn open_confined_file_stepwise_nofollow(
    root_dir: &Path,
    rel: &str,
) -> Result<File, UnifiedCatalogError> {
    let segments = extract_safe_relative_segments(rel)?;
    let canonical_root =
        std::fs::canonicalize(root_dir).map_err(|source| UnifiedCatalogError::Io {
            path: root_dir.to_path_buf(),
            source,
        })?;
    let mut cursor = root_dir.to_path_buf();
    for seg in &segments {
        cursor.push(seg);
        let meta = match std::fs::symlink_metadata(&cursor) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(UnifiedCatalogError::ReferenceNotFound(rel.to_string()));
            }
            Err(source) => {
                return Err(UnifiedCatalogError::Io {
                    path: cursor,
                    source,
                });
            }
        };
        if meta.file_type().is_symlink() {
            return Err(UnifiedCatalogError::SymlinkRejected(cursor));
        }
    }
    let canonical = std::fs::canonicalize(&cursor).map_err(|source| UnifiedCatalogError::Io {
        path: cursor.clone(),
        source,
    })?;
    if !canonical.starts_with(&canonical_root) {
        return Err(UnifiedCatalogError::SymlinkRejected(cursor));
    }
    File::open(&cursor).map_err(|source| UnifiedCatalogError::Io {
        path: cursor,
        source,
    })
}

/// Reads a confined file beneath `root_dir` via stepwise POSIX `openat(O_NOFOLLOW)`:
/// - Zero path-TOCTOU symlink escape across intermediate directories or leaf file
/// - Rejects non-regular files and hardlinks (`nlink() != 1` on Unix)
/// - Enforces strict `MAX_SKILL_BYTES` (`256 KiB`) ceiling via open-FD `fstat` + bounded `.take(MAX_SKILL_BYTES + 1)`
fn read_confined_file_nofollow_bounded(
    root_dir: &Path,
    rel: &str,
) -> Result<String, UnifiedCatalogError> {
    let display_path = root_dir.join(rel);
    let file = open_confined_file_stepwise_nofollow(root_dir, rel)?;
    let meta = file.metadata().map_err(|source| UnifiedCatalogError::Io {
        path: display_path.clone(),
        source,
    })?;
    if !meta.file_type().is_file() {
        return Err(UnifiedCatalogError::ReferenceNotFound(rel.to_string()));
    }
    #[cfg(unix)]
    if meta.nlink() != 1 {
        return Err(UnifiedCatalogError::HardlinkRejected(display_path));
    }
    if meta.len() > MAX_SKILL_BYTES as u64 {
        return Err(UnifiedCatalogError::FileTooLarge {
            path: display_path,
            max_bytes: MAX_SKILL_BYTES,
        });
    }
    let mut bytes = Vec::with_capacity((meta.len() as usize).min(MAX_SKILL_BYTES));
    file.take((MAX_SKILL_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|source| UnifiedCatalogError::Io {
            path: display_path.clone(),
            source,
        })?;
    if bytes.len() > MAX_SKILL_BYTES {
        return Err(UnifiedCatalogError::FileTooLarge {
            path: display_path,
            max_bytes: MAX_SKILL_BYTES,
        });
    }
    String::from_utf8(bytes).map_err(|e| UnifiedCatalogError::Io {
        path: display_path,
        source: std::io::Error::new(std::io::ErrorKind::InvalidData, e),
    })
}

fn collect_skill_md_paths_isolated(
    dir: &Path,
    canonical_root: &Path,
    acc: &mut Vec<PathBuf>,
    warnings: &mut Vec<String>,
) {
    let dir_meta = match std::fs::symlink_metadata(dir) {
        Ok(m) => m,
        Err(e) => {
            warnings.push(format!("Skipped unreadable dir '{}': {e}", dir.display()));
            return;
        }
    };
    if dir_meta.file_type().is_symlink() {
        warnings.push(format!(
            "Symlink directory rejected by path jail: {}",
            dir.display()
        ));
        return;
    }
    let Ok(canonical_dir) = std::fs::canonicalize(dir) else {
        warnings.push(format!("Failed to canonicalize dir: {}", dir.display()));
        return;
    };
    if !canonical_dir.starts_with(canonical_root) {
        warnings.push(format!(
            "Directory escaped canonical root jail: {}",
            dir.display()
        ));
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        warnings.push(format!("Cannot enumerate directory: {}", dir.display()));
        return;
    };
    let mut entries: Vec<PathBuf> = read_dir.flatten().map(|e| e.path()).collect();
    entries.sort();
    for entry in entries {
        let Ok(meta) = std::fs::symlink_metadata(&entry) else {
            warnings.push(format!("Cannot stat path: {}", entry.display()));
            continue;
        };
        if meta.file_type().is_symlink() {
            warnings.push(format!(
                "Symlink entry rejected by path jail: {}",
                entry.display()
            ));
            continue;
        }
        if meta.is_dir() {
            if entry
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == "node_modules" || n == ".git" || n == "references")
            {
                continue;
            }
            collect_skill_md_paths_isolated(&entry, canonical_root, acc, warnings);
        } else if meta.is_file() && entry.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
            match std::fs::canonicalize(&entry) {
                Ok(c) if c.starts_with(canonical_root) => acc.push(entry),
                _ => warnings.push(format!(
                    "SKILL.md escaped canonical root jail: {}",
                    entry.display()
                )),
            }
        }
    }
}

fn discover_reference_paths(
    skill_dir: &Path,
    canonical_root: &Path,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    let refs_dir = skill_dir.join("references");
    let Ok(meta) = std::fs::symlink_metadata(&refs_dir) else {
        return Vec::new();
    };
    if meta.file_type().is_symlink() {
        warnings.push(format!(
            "Rejected symlink references/ directory: {}",
            refs_dir.display()
        ));
        return Vec::new();
    }
    if !meta.is_dir() {
        return Vec::new();
    }
    let Ok(canonical_refs) = std::fs::canonicalize(&refs_dir) else {
        return Vec::new();
    };
    if !canonical_refs.starts_with(canonical_root) {
        warnings.push(format!(
            "references/ escaped canonical root: {}",
            refs_dir.display()
        ));
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&refs_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(m) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        if m.file_type().is_symlink() {
            warnings.push(format!("Rejected symlink reference file: {}", p.display()));
            continue;
        }
        #[cfg(unix)]
        if m.nlink() != 1 {
            warnings.push(format!(
                "Rejected hardlinked reference file: {}",
                p.display()
            ));
            continue;
        }
        if m.is_file() && p.extension().and_then(|e| e.to_str()) == Some("md") {
            if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                let rel_ref = format!("references/{fname}");
                if rel_ref.len() <= 256 {
                    out.push(rel_ref);
                }
            }
        }
    }
    out.sort();
    out.truncate(MAX_REFERENCE_PATHS);
    out
}

fn format_tier1_line(
    skill_id: &str,
    bucket: SkillSourceBucket,
    version: &str,
    desc: &str,
) -> String {
    format!(
        "- {} [{}@v{}]: {}",
        skill_id,
        bucket.as_str(),
        version,
        desc
    )
}

/// Enforces strict Zod-aligned Rust length bounds and actual rendered Tier-1 token ceiling (`<= 100` tokens)
/// without silent clamping: if a skill's description pushes its rendered Tier-1 line over 100 tokens,
/// truncates cleanly word-by-word and records a diagnostic warning.
fn fit_tier1_description(
    skill_id: &str,
    bucket: SkillSourceBucket,
    version: &str,
    raw_desc: &str,
    warnings: &mut Vec<String>,
) -> (String, usize) {
    let compact: String = raw_desc
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_SKILL_DESC_LEN)
        .collect();
    let compact = if compact.is_empty() {
        format!("Skill {skill_id}")
    } else {
        compact
    };

    let full_line = format_tier1_line(skill_id, bucket, version, &compact);
    let raw_tokens = estimate_token_count(&full_line);
    if raw_tokens <= MAX_TIER1_SKILL_TOKENS {
        return (compact, raw_tokens.max(1));
    }

    warnings.push(format!(
        "Tier-1 metadata for '{}' exceeded {} tokens ({} tok); truncated cleanly to fit budget",
        skill_id, MAX_TIER1_SKILL_TOKENS, raw_tokens
    ));

    let words: Vec<&str> = compact.split_whitespace().collect();
    let mut kept = String::new();
    for word in words {
        let candidate = if kept.is_empty() {
            word.to_string()
        } else {
            format!("{kept} {word}")
        };
        let line = format_tier1_line(skill_id, bucket, version, &candidate);
        if estimate_token_count(&line) <= MAX_TIER1_SKILL_TOKENS {
            kept = candidate;
        } else {
            break;
        }
    }
    if kept.is_empty() {
        // Fallback character truncation if single long token exceeded budget
        let prefix_len = format_tier1_line(skill_id, bucket, version, "").len();
        let avail = (MAX_TIER1_SKILL_TOKENS * 4)
            .saturating_sub(prefix_len + 4)
            .max(16);
        kept = compact.chars().take(avail).collect();
    }
    let final_line = format_tier1_line(skill_id, bucket, version, &kept);
    let final_tokens = estimate_token_count(&final_line).max(1);
    (kept, final_tokens)
}

fn parse_lenient_upstream_frontmatter(
    raw: &str,
    fallback_name: &str,
) -> (String, String, String, Vec<String>) {
    let stripped = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let mut name = truncate_chars(fallback_name, MAX_SKILL_NAME_LEN);
    let mut version = "1.0.0".to_string();
    let mut description = format!("Upstream skill {name}");
    let mut tags: Vec<String> = Vec::new();

    if let Some(rest) = stripped
        .strip_prefix("---\r\n")
        .or_else(|| stripped.strip_prefix("---\n"))
    {
        if let Some(end_idx) = rest.find("\n---") {
            let yaml_block = &rest[..end_idx];
            if let Ok(val) = serde_yaml::from_str::<serde_yaml::Value>(yaml_block) {
                if let Some(n) = val.get("name").and_then(|v| v.as_str()) {
                    let t = truncate_chars(n, MAX_SKILL_NAME_LEN);
                    if !t.is_empty() {
                        name = t;
                    }
                }
                if let Some(v) = val.get("version").and_then(|v| v.as_str()) {
                    let t = truncate_chars(v, MAX_SKILL_VERSION_LEN);
                    if !t.is_empty() {
                        version = t;
                    }
                }
                if let Some(d) = val.get("description").and_then(|v| v.as_str()) {
                    let compact: String = d.split_whitespace().collect::<Vec<_>>().join(" ");
                    if !compact.is_empty() {
                        description = compact.chars().take(MAX_SKILL_DESC_LEN).collect();
                    }
                }
                if let Some(seq) = val.get("tags").and_then(|v| v.as_sequence()) {
                    for item in seq {
                        if let Some(s) = item.as_str() {
                            let t = s.trim();
                            if !t.is_empty() && t.len() <= 48 && tags.len() < MAX_SKILL_TAGS {
                                tags.push(t.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    (name, version, description, tags)
}

fn infer_default_tags(skill_id: &str, description: &str, bucket: SkillSourceBucket) -> Vec<String> {
    let mut tags = BTreeSet::new();
    tags.insert(bucket.as_str().to_string());
    for part in skill_id.split(['-', '_']) {
        let p = part.trim().to_ascii_lowercase();
        if p.len() >= 2 && p.len() <= 48 {
            tags.insert(p);
        }
    }
    let lower = description.to_ascii_lowercase();
    for kw in [
        "chart",
        "dashboard",
        "slide",
        "oklch",
        "typography",
        "diagram",
        "a11y",
        "wcag",
        "i18n",
        "wireframe",
        "storytelling",
        "kpi",
        "polish",
        "audit",
        "state",
    ] {
        if lower.contains(kw) {
            tags.insert(kw.to_string());
        }
    }
    tags.into_iter().take(24).collect()
}

fn scan_directory_bucket(
    bucket_root: &Path,
    bucket: SkillSourceBucket,
    strict_frontmatter: bool,
    entries_by_id: &mut BTreeMap<String, UnifiedSkillEntry>,
    warnings: &mut Vec<String>,
) {
    let Ok(meta) = std::fs::symlink_metadata(bucket_root) else {
        return;
    };
    if meta.file_type().is_symlink() {
        warnings.push(format!(
            "Bucket root symlink rejected: {}",
            bucket_root.display()
        ));
        return;
    }
    if !meta.is_dir() {
        return;
    }
    let Ok(canonical_root) = std::fs::canonicalize(bucket_root) else {
        warnings.push(format!(
            "Cannot canonicalize bucket root: {}",
            bucket_root.display()
        ));
        return;
    };

    let mut skill_files = Vec::new();
    collect_skill_md_paths_isolated(bucket_root, &canonical_root, &mut skill_files, warnings);

    for skill_md_path in skill_files {
        let rel = skill_md_path
            .strip_prefix(bucket_root)
            .unwrap_or(&skill_md_path)
            .to_string_lossy()
            .replace('\\', "/");
        let raw = match read_confined_file_nofollow_bounded(bucket_root, &rel) {
            Ok(text) => text,
            Err(e) => {
                warnings.push(format!("Isolated failed skill '{rel}': {e}"));
                continue;
            }
        };
        if let Err(e) = scan_skill_markdown_safety(&rel, &raw) {
            warnings.push(format!("Isolated unsafe skill '{rel}' ({bucket:?}): {e}"));
            continue;
        }
        let fallback_name = skill_md_path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .unwrap_or("unnamed-skill")
            .to_string();

        let (
            name,
            version,
            raw_description,
            mut tags,
            category,
            primary_goal,
            deliverable_kinds,
            positive_triggers,
            anti_triggers,
        ) = if strict_frontmatter {
            match parse_and_validate_skill_frontmatter(&raw) {
                Ok(fm) => (
                    truncate_chars(&fm.name, MAX_SKILL_NAME_LEN),
                    truncate_chars(
                        fm.version.as_deref().unwrap_or("1.0.0"),
                        MAX_SKILL_VERSION_LEN,
                    ),
                    fm.description,
                    fm.tags
                        .into_iter()
                        .filter(|t| !t.trim().is_empty() && t.len() <= 48)
                        .take(MAX_SKILL_TAGS)
                        .collect(),
                    fm.category,
                    fm.primary_goal,
                    fm.deliverable_kinds,
                    fm.positive_triggers,
                    fm.anti_triggers,
                ),
                Err(e) => {
                    warnings.push(format!("Isolated invalid frontmatter in '{rel}': {e}"));
                    continue;
                }
            }
        } else {
            let (n, v, d, t) = parse_lenient_upstream_frontmatter(&raw, &fallback_name);
            let is_dashboard_peer = matches!(
                n.trim().to_ascii_lowercase().as_str(),
                "dashboard-design" | "dashboard-design-upstream"
            );
            let (dk, anti) = if is_dashboard_peer {
                (
                    vec!["app".to_string()],
                    vec![
                        "pitch deck".to_string(),
                        "slide deck".to_string(),
                        "keynote".to_string(),
                        "editorial showcase".to_string(),
                        "observatory".to_string(),
                        "portfolio".to_string(),
                        "museum".to_string(),
                        "exhibition".to_string(),
                        "landing page".to_string(),
                        "sequence diagram".to_string(),
                        "topology".to_string(),
                    ],
                )
            } else {
                (Vec::new(), Vec::new())
            };
            (n, v, d, t, None, None, dk, Vec::new(), anti)
        };

        let skill_id = truncate_chars(&name, MAX_SKILL_ID_LEN);
        let version = if version.is_empty() {
            "1.0.0".to_string()
        } else {
            version
        };
        let (description, tier1_tokens) =
            fit_tier1_description(&skill_id, bucket, &version, &raw_description, warnings);

        if tags.is_empty() {
            tags = infer_default_tags(&name, &description, bucket);
        }
        if let Some(ref cat) = category {
            if !tags.iter().any(|t| t == cat) && tags.len() < MAX_SKILL_TAGS {
                tags.push(cat.clone());
            }
        }
        let namespace = if bucket == SkillSourceBucket::HostSkills {
            let host_tag = format!("host:{skill_id}");
            if !tags.iter().any(|t| t == &host_tag) && tags.len() < MAX_SKILL_TAGS {
                tags.push(host_tag);
            }
            Some("host".to_string())
        } else {
            None
        };
        let host_css_vars = if matches!(
            skill_id.as_str(),
            "dashboard-design" | "dashboard-design-upstream"
        ) {
            DASHBOARD_DESIGN_HOST_CSS_VARS
                .iter()
                .map(|s| (*s).to_string())
                .collect()
        } else {
            Vec::new()
        };
        let skill_dir = skill_md_path.parent().unwrap_or(bucket_root);
        let reference_paths = discover_reference_paths(skill_dir, &canonical_root, warnings);
        let content_sha256 = sha256_hex(raw.as_bytes());

        entries_by_id
            .entry(skill_id.clone())
            .or_insert_with(|| UnifiedSkillEntry {
                skill_id,
                name,
                version,
                bucket,
                category,
                namespace,
                host_css_vars,
                description,
                primary_goal,
                deliverable_kinds,
                tags,
                positive_triggers,
                anti_triggers,
                reference_paths,
                tier1_token_estimate: tier1_tokens,
                content_sha256,
                source_root: Some(skill_dir.to_path_buf()),
                skill_md_rel_path: Some("SKILL.md".to_string()),
                inline_body: None,
            });
    }
}

fn load_sqlite_active_plugins_and_learn_cards(
    conn: &Connection,
    tenant_id: &str,
    project_id: Option<&str>,
    entries_by_id: &mut BTreeMap<String, UnifiedSkillEntry>,
    warnings: &mut Vec<String>,
) {
    // 1. Active SQLite skill_plugins (excluding quarantined)
    let plugin_sql = if project_id.is_some() {
        "SELECT plugin_slug, version, manifest_json, COALESCE(staging_package_sha256, '') \
         FROM skill_plugins \
         WHERE tenant_id = ?1 AND project_id = ?2 AND lifecycle_state = 'ACTIVE' AND quarantined = 0 \
         ORDER BY plugin_slug ASC"
    } else {
        "SELECT plugin_slug, version, manifest_json, COALESCE(staging_package_sha256, '') \
         FROM skill_plugins \
         WHERE tenant_id = ?1 AND lifecycle_state = 'ACTIVE' AND quarantined = 0 \
         ORDER BY plugin_slug ASC"
    };

    match conn.prepare(plugin_sql) {
        Ok(mut stmt) => {
            let map_row =
                |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, String, String, String)> {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                };
            let rows_result: rusqlite::Result<Vec<(String, String, String, String)>> =
                if let Some(pid) = project_id {
                    stmt.query_map(params![tenant_id, pid], map_row)
                        .map(|iter| iter.flatten().collect())
                } else {
                    stmt.query_map(params![tenant_id], map_row)
                        .map(|iter| iter.flatten().collect())
                };
            match rows_result {
                Ok(rows) => {
                    for (slug, version, manifest_json, pkg_sha) in rows {
                        let parsed = serde_json::from_str::<serde_json::Value>(&manifest_json)
                            .unwrap_or_else(|_| serde_json::json!({}));
                        let description = parsed
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().chars().take(600).collect::<String>())
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| format!("Installed active plugin '{slug}'"));
                        let tags: Vec<String> = parsed
                            .get("tags")
                            .and_then(|v| v.as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|v| v.as_str())
                                    .map(|s| s.trim().to_string())
                                    .filter(|s| !s.is_empty() && s.len() <= 48)
                                    .take(24)
                                    .collect()
                            })
                            .filter(|v: &Vec<String>| !v.is_empty())
                            .unwrap_or_else(|| {
                                infer_default_tags(
                                    &slug,
                                    &description,
                                    SkillSourceBucket::SqlitePlugin,
                                )
                            });
                        let content_sha256 = if pkg_sha.len() == 64
                            && pkg_sha.bytes().all(|b| b.is_ascii_hexdigit())
                        {
                            pkg_sha.to_ascii_lowercase()
                        } else {
                            sha256_hex(format!("{slug}:{version}:{manifest_json}").as_bytes())
                        };
                        let safe_name = truncate_chars(&slug, MAX_SKILL_NAME_LEN);
                        let safe_version = {
                            let v = truncate_chars(&version, MAX_SKILL_VERSION_LEN);
                            if v.is_empty() {
                                "1.0.0".to_string()
                            } else {
                                v
                            }
                        };
                        let skill_id =
                            truncate_chars(&format!("plugin:{safe_name}"), MAX_SKILL_ID_LEN);
                        let (fitted_desc, tier1_tokens) = fit_tier1_description(
                            &skill_id,
                            SkillSourceBucket::SqlitePlugin,
                            &safe_version,
                            &description,
                            warnings,
                        );
                        entries_by_id.insert(
                            skill_id.clone(),
                            UnifiedSkillEntry {
                                skill_id,
                                name: safe_name,
                                version: safe_version,
                                bucket: SkillSourceBucket::SqlitePlugin,
                                category: None,
                                namespace: None,
                                host_css_vars: Vec::new(),
                                description: fitted_desc,
                                primary_goal: None,
                                deliverable_kinds: Vec::new(),
                                tags,
                                positive_triggers: Vec::new(),
                                anti_triggers: Vec::new(),
                                reference_paths: Vec::new(),
                                tier1_token_estimate: tier1_tokens,
                                content_sha256,
                                source_root: None,
                                skill_md_rel_path: None,
                                inline_body: Some(manifest_json),
                            },
                        );
                    }
                }
                Err(e) => warnings.push(format!("SQLite skill_plugins query warning: {e}")),
            }
        }
        Err(e) => warnings.push(format!("SQLite skill_plugins unavailable: {e}")),
    }

    // 2. Approved (ACCEPTED) HUMAN_ONLY LEARN knowledge_cards
    let card_sql = if project_id.is_some() {
        "SELECT id, category, title, content, content_sha256 \
         FROM knowledge_cards \
         WHERE tenant_id = ?1 AND project_id = ?2 AND status = 'ACCEPTED' \
         ORDER BY id ASC"
    } else {
        "SELECT id, category, title, content, content_sha256 \
         FROM knowledge_cards \
         WHERE tenant_id = ?1 AND status = 'ACCEPTED' \
         ORDER BY id ASC"
    };

    match conn.prepare(card_sql) {
        Ok(mut stmt) => {
            type LearnCardRow = (String, String, String, String, String);
            let map_card = |r: &rusqlite::Row<'_>| -> rusqlite::Result<LearnCardRow> {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            };
            let rows_result: rusqlite::Result<Vec<LearnCardRow>> = if let Some(pid) = project_id {
                stmt.query_map(params![tenant_id, pid], map_card)
                    .map(|iter| iter.flatten().collect())
            } else {
                stmt.query_map(params![tenant_id], map_card)
                    .map(|iter| iter.flatten().collect())
            };
            match rows_result {
                Ok(rows) => {
                    for (card_id, category, title, content, content_sha) in rows {
                        let digest = if content_sha.len() == 64
                            && content_sha.bytes().all(|b| b.is_ascii_hexdigit())
                        {
                            content_sha.to_ascii_lowercase()
                        } else {
                            sha256_hex(content.as_bytes())
                        };
                        let raw_desc = format!("[{category}] {title}");
                        let safe_name = truncate_chars(&title, MAX_SKILL_NAME_LEN);
                        let skill_id =
                            truncate_chars(&format!("learn:{card_id}"), MAX_SKILL_ID_LEN);
                        let (desc, tier1_tokens) = fit_tier1_description(
                            &skill_id,
                            SkillSourceBucket::LearnCard,
                            "1.0.0",
                            &raw_desc,
                            warnings,
                        );
                        entries_by_id.insert(
                            skill_id.clone(),
                            UnifiedSkillEntry {
                                skill_id,
                                name: safe_name,
                                version: "1.0.0".to_string(),
                                bucket: SkillSourceBucket::LearnCard,
                                category: None,
                                namespace: None,
                                host_css_vars: Vec::new(),
                                description: desc,
                                primary_goal: None,
                                deliverable_kinds: Vec::new(),
                                tags: vec!["learn".to_string(), category.to_ascii_lowercase()],
                                positive_triggers: Vec::new(),
                                anti_triggers: Vec::new(),
                                reference_paths: Vec::new(),
                                tier1_token_estimate: tier1_tokens,
                                content_sha256: digest,
                                source_root: None,
                                skill_md_rel_path: None,
                                inline_body: Some(content),
                            },
                        );
                    }
                }
                Err(e) => warnings.push(format!("SQLite knowledge_cards query warning: {e}")),
            }
        }
        Err(e) => warnings.push(format!("SQLite knowledge_cards unavailable: {e}")),
    }

    // 3. Story 17.2 V20 Orphan Repair: SQLite `user_skill_registry` (PASS verdict only)
    load_sqlite_user_skills_and_global_materials(
        conn,
        tenant_id,
        project_id,
        entries_by_id,
        warnings,
    );
}

fn load_sqlite_user_skills_and_global_materials(
    conn: &Connection,
    tenant_id: &str,
    project_id: Option<&str>,
    entries_by_id: &mut BTreeMap<String, UnifiedSkillEntry>,
    warnings: &mut Vec<String>,
) {
    // 3a. V20 `user_skill_registry` (strict tenant isolation; includes global project_id IS NULL + matching project_id)
    let user_skill_sql = if project_id.is_some() {
        "SELECT id, skill_slug, COALESCE(repo_source_url, ''), skill_md_path, header_tokens \
         FROM user_skill_registry \
         WHERE tenant_id = ?1 AND (project_id IS NULL OR project_id = ?2) AND security_scan_verdict = 'PASS' \
         ORDER BY skill_slug ASC"
    } else {
        "SELECT id, skill_slug, COALESCE(repo_source_url, ''), skill_md_path, header_tokens \
         FROM user_skill_registry \
         WHERE tenant_id = ?1 AND security_scan_verdict = 'PASS' \
         ORDER BY skill_slug ASC"
    };
    match conn.prepare(user_skill_sql) {
        Ok(mut stmt) => {
            type UserSkillRow = (String, String, String, String, i64);
            let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<UserSkillRow> {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            };
            let rows_res: rusqlite::Result<Vec<UserSkillRow>> = if let Some(pid) = project_id {
                stmt.query_map(params![tenant_id, pid], map_row)
                    .map(|iter| iter.flatten().collect())
            } else {
                stmt.query_map(params![tenant_id], map_row)
                    .map(|iter| iter.flatten().collect())
            };
            match rows_res {
                Ok(rows) => {
                    for (row_id, slug, repo_url, skill_md_path, header_tokens) in rows {
                        let safe_slug = truncate_chars(&slug, MAX_SKILL_NAME_LEN);
                        if safe_slug.is_empty() {
                            continue;
                        }
                        let skill_id =
                            truncate_chars(&format!("user-skill:{safe_slug}"), MAX_SKILL_ID_LEN);
                        let raw_desc = if repo_url.trim().is_empty() {
                            format!("User packaged skill '{safe_slug}' ({skill_md_path})")
                        } else {
                            format!("User packaged skill '{safe_slug}' from {repo_url}")
                        };
                        let (desc, _) = fit_tier1_description(
                            &skill_id,
                            SkillSourceBucket::UserSkill,
                            "1.0.0",
                            &raw_desc,
                            warnings,
                        );
                        let tok_est = usize::try_from(header_tokens)
                            .unwrap_or(1)
                            .clamp(1, MAX_TIER1_SKILL_TOKENS);
                        let digest = sha256_hex(
                            format!("user-skill:{row_id}:{safe_slug}:{skill_md_path}").as_bytes(),
                        );
                        entries_by_id.insert(
                            skill_id.clone(),
                            UnifiedSkillEntry {
                                skill_id,
                                name: safe_slug.clone(),
                                version: "1.0.0".to_string(),
                                bucket: SkillSourceBucket::UserSkill,
                                category: Some("user-skill".to_string()),
                                namespace: Some("user".to_string()),
                                host_css_vars: Vec::new(),
                                description: desc,
                                primary_goal: None,
                                deliverable_kinds: Vec::new(),
                                tags: vec!["user-skill".to_string(), safe_slug],
                                positive_triggers: Vec::new(),
                                anti_triggers: Vec::new(),
                                reference_paths: Vec::new(),
                                tier1_token_estimate: tok_est,
                                content_sha256: digest,
                                source_root: None,
                                skill_md_rel_path: Some(skill_md_path),
                                inline_body: Some(raw_desc),
                            },
                        );
                    }
                }
                Err(e) => warnings.push(format!("SQLite user_skill_registry query warning: {e}")),
            }
        }
        Err(e) => {
            if !e.to_string().contains("no such table") {
                warnings.push(format!("SQLite user_skill_registry unavailable: {e}"));
            }
        }
    }

    // 3b. V42 `user_global_materials` (strict tenant isolation across all projects)
    let user_mat_sql = "SELECT id, slug, title, plain_description, prompt_term, material_kind, fx_channel, payload_json \
         FROM user_global_materials \
         WHERE tenant_id = ?1 \
         ORDER BY slug ASC";
    match conn.prepare(user_mat_sql) {
        Ok(mut stmt) => {
            type UserMatRow = (
                String,
                String,
                String,
                String,
                String,
                String,
                String,
                String,
            );
            let rows_res: rusqlite::Result<Vec<UserMatRow>> = stmt
                .query_map(params![tenant_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                    ))
                })
                .map(|iter| iter.flatten().collect());
            match rows_res {
                Ok(rows) => {
                    for (
                        row_id,
                        slug,
                        title,
                        plain_desc,
                        prompt_term,
                        material_kind,
                        fx_channel,
                        payload_json,
                    ) in rows
                    {
                        let safe_slug = truncate_chars(&slug, MAX_SKILL_NAME_LEN);
                        if safe_slug.is_empty() {
                            continue;
                        }
                        let skill_id =
                            truncate_chars(&format!("user-material:{safe_slug}"), MAX_SKILL_ID_LEN);
                        let raw_desc =
                            format!("[{material_kind}/{fx_channel}] {title}: {plain_desc}");
                        let (desc, tok_est) = fit_tier1_description(
                            &skill_id,
                            SkillSourceBucket::UserMaterial,
                            "1.0.0",
                            &raw_desc,
                            warnings,
                        );
                        let digest = sha256_hex(
                            format!("user-material:{row_id}:{safe_slug}:{payload_json}").as_bytes(),
                        );
                        let mut tags = vec![
                            "user-material".to_string(),
                            truncate_chars(&material_kind, 48),
                            truncate_chars(&fx_channel, 48),
                        ];
                        let pt = truncate_chars(&prompt_term, 48);
                        if !pt.is_empty() && !tags.contains(&pt) {
                            tags.push(pt);
                        }
                        entries_by_id.insert(
                            skill_id.clone(),
                            UnifiedSkillEntry {
                                skill_id,
                                name: truncate_chars(&title, MAX_SKILL_NAME_LEN),
                                version: "1.0.0".to_string(),
                                bucket: SkillSourceBucket::UserMaterial,
                                category: Some(material_kind),
                                namespace: Some("user-material".to_string()),
                                host_css_vars: Vec::new(),
                                description: desc,
                                primary_goal: None,
                                deliverable_kinds: Vec::new(),
                                tags,
                                positive_triggers: Vec::new(),
                                anti_triggers: Vec::new(),
                                reference_paths: Vec::new(),
                                tier1_token_estimate: tok_est,
                                content_sha256: digest,
                                source_root: None,
                                skill_md_rel_path: None,
                                inline_body: Some(payload_json),
                            },
                        );
                    }
                }
                Err(e) => warnings.push(format!("SQLite user_global_materials query warning: {e}")),
            }
        }
        Err(e) => {
            if !e.to_string().contains("no such table") {
                warnings.push(format!("SQLite user_global_materials unavailable: {e}"));
            }
        }
    }
}

fn render_deterministic_tier1_index(entries: &[&UnifiedSkillEntry]) -> String {
    let mut lines = Vec::with_capacity(entries.len() + 1);
    lines.push("# Unified Tier-1 Skill Index (Deterministic Sorted <= 100 tok/skill)".to_string());
    for e in entries {
        lines.push(format_tier1_line(
            &e.skill_id,
            e.bucket,
            &e.version,
            &e.description,
        ));
    }
    lines.join("\n")
}

fn compute_catalog_sha256(entries: &[UnifiedSkillEntry]) -> String {
    let mut hasher = Sha256::new();
    for e in entries {
        hasher.update(e.skill_id.as_bytes());
        hasher.update(b"\0");
        hasher.update(e.version.as_bytes());
        hasher.update(b"\0");
        hasher.update(e.bucket.as_str().as_bytes());
        hasher.update(b"\0");
        hasher.update(e.content_sha256.as_bytes());
        hasher.update(b"\n");
    }
    format!("{:x}", hasher.finalize())
}

/// Strip common Vietnamese diacritics so both accented and unaccented queries match cleanly.
fn fold_vietnamese_ascii(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let mapped = match ch {
            'á' | 'à' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ắ' | 'ằ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ấ' | 'ầ'
            | 'ẩ' | 'ẫ' | 'ậ' | 'Á' | 'À' | 'Ả' | 'Ã' | 'Ạ' | 'Ă' | 'Ắ' | 'Ằ' | 'Ẳ' | 'Ẵ' | 'Ặ'
            | 'Â' | 'Ấ' | 'Ầ' | 'Ẩ' | 'Ẫ' | 'Ậ' => 'a',
            'é' | 'è' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ế' | 'ề' | 'ể' | 'ễ' | 'ệ' | 'É' | 'È' | 'Ẻ'
            | 'Ẽ' | 'Ẹ' | 'Ê' | 'Ế' | 'Ề' | 'Ể' | 'Ễ' | 'Ệ' => 'e',
            'í' | 'ì' | 'ỉ' | 'ĩ' | 'ị' | 'Í' | 'Ì' | 'Ỉ' | 'Ĩ' | 'Ị' => 'i',
            'ó' | 'ò' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ố' | 'ồ' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ớ' | 'ờ'
            | 'ở' | 'ỡ' | 'ợ' | 'Ó' | 'Ò' | 'Ỏ' | 'Õ' | 'Ọ' | 'Ô' | 'Ố' | 'Ồ' | 'Ổ' | 'Ỗ' | 'Ộ'
            | 'Ơ' | 'Ớ' | 'Ờ' | 'Ở' | 'Ỡ' | 'Ợ' => 'o',
            'ú' | 'ù' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ứ' | 'ừ' | 'ử' | 'ữ' | 'ự' | 'Ú' | 'Ù' | 'Ủ'
            | 'Ũ' | 'Ụ' | 'Ư' | 'Ứ' | 'Ừ' | 'Ử' | 'Ữ' | 'Ự' => 'u',
            'ý' | 'ỳ' | 'ỷ' | 'ỹ' | 'ỵ' | 'Ý' | 'Ỳ' | 'Ỷ' | 'Ỹ' | 'Ỵ' => 'y',
            'đ' | 'Đ' => 'd',
            other => other.to_ascii_lowercase(),
        };
        out.push(mapped);
    }
    out
}

fn tokenize_folded(text: &str) -> Vec<String> {
    fold_vietnamese_ascii(text)
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| s.len() >= 2)
        .map(str::to_string)
        .collect()
}

/// Expands Vietnamese and English design/data storytelling phrases into canonical routing terms.
fn expand_multilingual_query_terms(query: &str) -> Vec<String> {
    let folded = fold_vietnamese_ascii(query);
    let mut terms: Vec<String> = tokenize_folded(query);

    const PHRASE_MAP: &[(&str, &[&str])] = &[
        (
            "bieu do",
            &["chart", "data", "viz", "storyteller", "dashboard", "kpi"],
        ),
        (
            "ke chuyen du lieu",
            &[
                "data",
                "viz",
                "storyteller",
                "storytelling",
                "narrative",
                "chart",
            ],
        ),
        (
            "bang dieu khien",
            &["dashboard", "design", "ux", "kpi", "table", "drawer"],
        ),
        (
            "thuyet trinh",
            &["slide", "stageshow", "presentation", "deck", "storyteller"],
        ),
        (
            "trinh chieu",
            &["slide", "stageshow", "presentation", "deck"],
        ),
        ("slide", &["stageshow", "slide", "presentation", "deck"]),
        (
            "thiet ke ung dung",
            &[
                "map-userflow",
                "sketch",
                "monochrome",
                "wireframe",
                "craft-screen",
            ],
        ),
        (
            "luong nguoi dung",
            &[
                "userflow",
                "dag",
                "navigation",
                "sketch",
                "monochrome",
                "wireframe",
            ],
        ),
        (
            "userflow",
            &["userflow", "dag", "navigation", "wireframe", "sketch"],
        ),
        (
            "feature map",
            &["userflow", "navigation", "sitemap", "sketch"],
        ),
        (
            "phac thao",
            &[
                "sketch",
                "monochrome",
                "wireframe",
                "structural",
                "map-userflow",
            ],
        ),
        ("mau sac", &["oklch", "palette", "color", "theme", "token"]),
        ("bang mau", &["oklch", "palette", "color", "theme"]),
        ("kieu chu", &["typography", "font", "scale", "numerals"]),
        ("chu viet", &["typography", "microcopy", "i18n"]),
        ("so do", &["archify", "diagram", "svg", "flow", "topology"]),
        (
            "kien truc",
            &["archify", "diagram", "architecture", "topology"],
        ),
        (
            "trang thai",
            &["flow", "state", "completer", "loading", "empty", "error"],
        ),
        (
            "kiem thu",
            &["eval", "gate", "audit", "verify", "simulation"],
        ),
        ("nguoi dung", &["user", "simulation", "ux", "persona"]),
        ("truy cap", &["a11y", "wcag", "responsive", "contrast"]),
        ("viet hoa", &["i18n", "microcopy", "ux"]),
        ("cham chut", &["impeccable", "polish", "craft", "slop"]),
        (
            "doanh thu",
            &["chart", "data", "viz", "storyteller", "kpi", "dashboard"],
        ),
        ("chi so", &["kpi", "dashboard", "chart", "data", "viz"]),
        (
            "ceo",
            &["executive", "storyteller", "slide", "dashboard", "kpi"],
        ),
        (
            "chuyen dong",
            &[
                "motion",
                "animation",
                "choreography",
                "spring",
                "transition",
            ],
        ),
        (
            "hieu ung",
            &[
                "fx",
                "shader",
                "motion",
                "animation",
                "glsl",
                "canvas",
                "blur",
            ],
        ),
        (
            "chuyen canh",
            &[
                "transition",
                "motion",
                "choreography",
                "slide",
                "flip",
                "wipe",
            ],
        ),
        (
            "cuon trang",
            &["scroll", "motion", "reveal", "choreography", "timeline"],
        ),
        (
            "shader",
            &["shader", "glsl", "webgl", "threejs", "fx", "sdf"],
        ),
        ("kinh mo", &["glassmorphism", "blur", "shader", "fx"]),
        ("3d", &["threejs", "webgl", "shader", "fx"]),
        (
            "website sang tao",
            &["creative", "direction", "website", "motion", "editorial"],
        ),
        (
            "landing page",
            &["website", "creative", "direction", "motion", "hero"],
        ),
        (
            "motion",
            &[
                "motion",
                "choreography",
                "spring",
                "waapi",
                "flip",
                "animation",
            ],
        ),
        (
            "transition",
            &["transition", "motion", "choreography", "slide", "flip"],
        ),
        (
            "animation",
            &["animation", "motion", "choreography", "spring", "shader"],
        ),
        ("glassmorphism", &["glassmorphism", "blur", "shader", "fx"]),
        (
            "scroll",
            &["scroll", "motion", "choreography", "reveal", "timeline"],
        ),
        ("optics", &["optics", "refraction", "shader", "webgl", "fx"]),
        (
            "refraction",
            &["refraction", "optics", "shader", "webgl", "glsl", "fx"],
        ),
        ("frost", &["frost", "glassmorphism", "blur", "shader", "fx"]),
        (
            "khuc xa",
            &["refraction", "optics", "shader", "webgl", "fx"],
        ),
        (
            "pitch deck",
            &["deck", "slide", "stageshow", "presentation"],
        ),
        (
            "observatory",
            &[
                "observatory",
                "website",
                "editorial",
                "creative",
                "showcase",
            ],
        ),
        (
            "crm",
            &["crm", "saas", "dashboard", "table", "drawer", "kpi"],
        ),
        ("saas", &["saas", "dashboard", "table", "kpi", "drawer"]),
    ];

    for (phrase, expansions) in PHRASE_MAP {
        if folded.contains(phrase) {
            for exp in *expansions {
                terms.push((*exp).to_string());
            }
        }
    }
    terms
}

fn is_valid_optional_pack_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn contains_folded_phrase(folded_haystack: &str, raw_phrase: &str) -> bool {
    let phrase = fold_vietnamese_ascii(raw_phrase);
    let trimmed = phrase.trim();
    if trimmed.is_empty() {
        return false;
    }
    let hay_bytes = folded_haystack.as_bytes();
    let trimmed_bytes = trimmed.as_bytes();
    let starts_alnum = trimmed_bytes
        .first()
        .is_some_and(|b| b.is_ascii_alphanumeric());
    let ends_alnum = trimmed_bytes
        .last()
        .is_some_and(|b| b.is_ascii_alphanumeric());

    let last_word = trimmed
        .split(|c: char| !c.is_ascii_alphanumeric())
        .rfind(|s| !s.is_empty())
        .unwrap_or("");
    let allow_english_plural = ends_alnum
        && last_word.len() >= 3
        && last_word.bytes().all(|b| b.is_ascii_alphabetic())
        && !last_word.ends_with('s');

    let mut start = 0usize;
    while let Some(rel) = folded_haystack[start..].find(trimmed) {
        let abs = start + rel;
        let end = abs + trimmed.len();
        let left_ok = !starts_alnum || abs == 0 || !hay_bytes[abs - 1].is_ascii_alphanumeric();
        let right_ok =
            if !ends_alnum || end == hay_bytes.len() || !hay_bytes[end].is_ascii_alphanumeric() {
                true
            } else if allow_english_plural {
                let s_plural = hay_bytes.get(end) == Some(&b's')
                    && (end + 1 == hay_bytes.len() || !hay_bytes[end + 1].is_ascii_alphanumeric());
                let es_plural = hay_bytes.get(end..end + 2) == Some(b"es")
                    && (end + 2 == hay_bytes.len() || !hay_bytes[end + 2].is_ascii_alphanumeric());
                s_plural || es_plural
            } else {
                false
            };
        if left_ok && right_ok {
            return true;
        }
        start = abs + trimmed.len();
    }
    false
}

fn discover_optional_jit_packs(
    bundle_dir: &Path,
    warnings: &mut Vec<String>,
) -> Vec<DiscoveredOptionalJitPack> {
    let packs_root = bundle_dir.join("optional-packs");
    let Ok(root_meta) = std::fs::symlink_metadata(&packs_root) else {
        return Vec::new();
    };
    if root_meta.file_type().is_symlink() {
        warnings.push(format!(
            "Symlink optional-packs/ directory rejected by path jail: {}",
            packs_root.display()
        ));
        return Vec::new();
    }
    if !root_meta.is_dir() {
        return Vec::new();
    }
    let Ok(canonical_bundle) = std::fs::canonicalize(bundle_dir) else {
        return Vec::new();
    };
    let Ok(canonical_packs_root) = std::fs::canonicalize(&packs_root) else {
        return Vec::new();
    };
    if !canonical_packs_root.starts_with(&canonical_bundle) {
        warnings.push(format!(
            "optional-packs/ escaped design-craft canonical root: {}",
            packs_root.display()
        ));
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&packs_root) else {
        return Vec::new();
    };
    let mut pack_dirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    pack_dirs.sort();

    let mut discovered = Vec::new();
    let mut seen_pack_ids = BTreeSet::new();
    for pack_dir in pack_dirs {
        let Ok(dir_meta) = std::fs::symlink_metadata(&pack_dir) else {
            continue;
        };
        if dir_meta.file_type().is_symlink() {
            warnings.push(format!(
                "Symlink optional pack directory rejected: {}",
                pack_dir.display()
            ));
            continue;
        }
        if !dir_meta.is_dir() {
            continue;
        }
        let Ok(canonical_pack) = std::fs::canonicalize(&pack_dir) else {
            continue;
        };
        if !canonical_pack.starts_with(&canonical_packs_root) {
            warnings.push(format!(
                "Optional pack escaped optional-packs/ jail: {}",
                pack_dir.display()
            ));
            continue;
        }

        let manifest_raw = match read_confined_file_nofollow_bounded(&pack_dir, "manifest.json") {
            Ok(raw) => raw,
            Err(e) => {
                warnings.push(format!(
                    "Isolated optional pack '{}' manifest error: {e}",
                    pack_dir.display()
                ));
                continue;
            }
        };
        let mut manifest: OptionalJitPackManifest = match serde_json::from_str(&manifest_raw) {
            Ok(m) => m,
            Err(e) => {
                warnings.push(format!(
                    "Isolated invalid optional pack manifest in '{}': {e}",
                    pack_dir.display()
                ));
                continue;
            }
        };
        if !is_valid_optional_pack_id(&manifest.id) {
            warnings.push(format!(
                "Isolated optional pack with invalid id '{}'",
                manifest.id
            ));
            continue;
        }
        if !matches!(
            manifest.kind.as_str(),
            "local-jit-pack" | "opt-in-specialist" | "external-cli-peer"
        ) {
            warnings.push(format!(
                "Isolated optional pack '{}' with invalid kind '{}' (expected 'local-jit-pack', 'opt-in-specialist', or 'external-cli-peer')",
                manifest.id, manifest.kind
            ));
            continue;
        }
        if !seen_pack_ids.insert(manifest.id.clone()) {
            warnings.push(format!(
                "Isolated duplicate optional pack id '{}' in '{}'",
                manifest.id,
                pack_dir.display()
            ));
            continue;
        }

        let skill_rel = if manifest.skill_entry.trim().is_empty() {
            "SKILL.md".to_string()
        } else {
            manifest.skill_entry.trim().to_string()
        };
        let skill_raw = match read_confined_file_nofollow_bounded(&pack_dir, &skill_rel) {
            Ok(s) => s,
            Err(e) => {
                warnings.push(format!(
                    "Isolated optional pack '{}' missing/unsafe {}: {e}",
                    manifest.id, skill_rel
                ));
                continue;
            }
        };
        if let Err(e) = parse_and_validate_skill_frontmatter(&skill_raw) {
            warnings.push(format!(
                "Isolated optional pack '{}' invalid SKILL.md frontmatter: {e}",
                manifest.id
            ));
            continue;
        }
        if let Err(e) = scan_skill_markdown_safety(&skill_rel, &skill_raw) {
            warnings.push(format!(
                "Isolated optional pack '{}' unsafe SKILL.md: {e}",
                manifest.id
            ));
            continue;
        }

        let mut invalid_declared_ref = false;
        for declared_ref in &manifest.reference_paths {
            let trimmed_ref = declared_ref.trim();
            if !trimmed_ref.starts_with("references/")
                || !trimmed_ref.ends_with(".md")
                || extract_safe_relative_segments(trimmed_ref).is_err()
            {
                warnings.push(format!(
                    "Isolated optional pack '{}' invalid/unsafe referencePath '{}'",
                    manifest.id, declared_ref
                ));
                invalid_declared_ref = true;
                break;
            }
            match read_confined_file_nofollow_bounded(&pack_dir, trimmed_ref) {
                Ok(content) => {
                    if let Err(e) = scan_skill_markdown_safety(trimmed_ref, &content) {
                        warnings.push(format!(
                            "Isolated optional pack '{}' unsafe reference '{}': {e}",
                            manifest.id, trimmed_ref
                        ));
                        invalid_declared_ref = true;
                        break;
                    }
                }
                Err(e) => {
                    warnings.push(format!(
                        "Isolated optional pack '{}' unreadable reference '{}': {e}",
                        manifest.id, trimmed_ref
                    ));
                    invalid_declared_ref = true;
                    break;
                }
            }
        }
        if invalid_declared_ref {
            continue;
        }

        let reference_paths = discover_reference_paths(&pack_dir, &canonical_pack, warnings);
        manifest.reference_paths = reference_paths.clone();
        let dir_name = pack_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&manifest.id);
        let skill_sha256 = sha256_hex(skill_raw.as_bytes());
        let jit_token_estimate = estimate_token_count(&skill_raw);

        discovered.push(DiscoveredOptionalJitPack {
            local_path: format!("optional-packs/{dir_name}"),
            manifest,
            pack_dir,
            skill_rel_path: skill_rel,
            skill_sha256,
            jit_token_estimate,
            reference_paths,
        });
    }

    discovered.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
    discovered
}

fn effective_pack_default_opt_in(
    manifest: &OptionalJitPackManifest,
    peer_opt: Option<&OptionalPeerSpec>,
) -> bool {
    let is_opt_in_specialist = manifest.resolved_governance_tier()
        == GovernanceTier::OptInSpecialist
        || peer_opt
            .is_some_and(|p| p.resolved_governance_tier() == GovernanceTier::OptInSpecialist);
    if is_opt_in_specialist {
        false
    } else {
        manifest.default_opt_in || peer_opt.is_some_and(|p| p.default_opt_in)
    }
}

impl UnifiedSkillCatalog {
    /// Dynamically discovers all skills across the 4 canonical buckets with `O_NOFOLLOW`,
    /// canonical path-jail, and per-plugin fault isolation.
    pub fn discover(
        repo_root: &Path,
        conn: Option<&Connection>,
        tenant_id: &str,
        project_id: Option<&str>,
    ) -> Self {
        let mut entries_by_id: BTreeMap<String, UnifiedSkillEntry> = BTreeMap::new();
        let mut warnings: Vec<String> = Vec::new();
        let mut optional_peers: Vec<OptionalPeerSpec> = Vec::new();
        let mut optional_packs: Vec<DiscoveredOptionalJitPack> = Vec::new();

        // Bucket 1: Canonical Host-Runtime Skills (`packages/host-skills`)
        let host_root = repo_root.join(HOST_SKILLS_RELATIVE_DIR);
        scan_directory_bucket(
            &host_root,
            SkillSourceBucket::HostSkills,
            true,
            &mut entries_by_id,
            &mut warnings,
        );

        // Bucket 2: Standalone `design-craft` — ALWAYS run `mount_design_craft_bundle_at` /
        // `mount_default_design_craft_plugin` validation so `plugin.json`, `design-auditor` read-only,
        // `optionalPeers`, and `phaseSkillMap` contracts are unconditionally enforced.
        let canonical_dc_root = repo_root.join(CANONICAL_DESIGN_CRAFT_RELATIVE_DIR);
        let default_dc_mount = if canonical_dc_root.is_dir() {
            mount_design_craft_bundle_at(repo_root, CANONICAL_DESIGN_CRAFT_RELATIVE_DIR)
        } else {
            mount_default_design_craft_plugin(repo_root)
        };
        match default_dc_mount {
            Ok(mounted) => {
                let skills_dir = mounted.bundle_dir.join("skills");
                scan_directory_bucket(
                    &skills_dir,
                    SkillSourceBucket::DesignCraft,
                    true,
                    &mut entries_by_id,
                    &mut warnings,
                );
                optional_peers = mounted.manifest.optional_peers.clone();
                // Auto-discover Zone-2 optional JIT packs (`optional-packs/*/manifest.json`)
                // WITHOUT inserting them into `entries_by_id`, keeping `tier1_index_sha256`
                // 100% byte-identical on baseline/CRUD prompts (`BS-08`).
                optional_packs = discover_optional_jit_packs(&mounted.bundle_dir, &mut warnings);
            }
            Err(e) => warnings.push(format!(
                "Default design-craft contract validation warning (isolated): {e}"
            )),
        }

        // Bucket 3: Verbatim Upstream Community Skills (`packages/builtin-skills/upstream-skills`)
        let upstream_root = repo_root.join(UPSTREAM_SKILLS_RELATIVE_DIR);
        scan_directory_bucket(
            &upstream_root,
            SkillSourceBucket::UpstreamVerbatim,
            false,
            &mut entries_by_id,
            &mut warnings,
        );

        // Bucket 4: SQLite ACTIVE `skill_plugins` + ACCEPTED `knowledge_cards` (`HUMAN_ONLY`)
        if let Some(db) = conn {
            load_sqlite_active_plugins_and_learn_cards(
                db,
                tenant_id,
                project_id,
                &mut entries_by_id,
                &mut warnings,
            );
        }

        let entries: Vec<UnifiedSkillEntry> = entries_by_id.into_values().collect();
        let catalog_sha256 = compute_catalog_sha256(&entries);
        // Keep Zone-1 `tier1_index_sha256` 100% byte-invariant when user-saved V20 skills,
        // V42 user_global_materials, accepted LearnCards (`learn:*`), or dynamic SQLite plugins
        // (`plugin:*`) are added/mutated (Story 17.2 AC-03 / Story 18.3 H3 / BS-08).
        let zone1_entries: Vec<&UnifiedSkillEntry> = entries
            .iter()
            .filter(|e| {
                !matches!(
                    e.bucket,
                    SkillSourceBucket::UserSkill
                        | SkillSourceBucket::UserMaterial
                        | SkillSourceBucket::LearnCard
                        | SkillSourceBucket::SqlitePlugin
                ) && !e.skill_id.starts_with("learn:")
                    && !e.skill_id.starts_with("plugin:")
            })
            .collect();
        let zone1_tier1_index = render_deterministic_tier1_index(&zone1_entries);
        let tier1_index_sha256 = sha256_hex(zone1_tier1_index.as_bytes());

        Self {
            entries,
            warnings,
            catalog_sha256,
            zone1_tier1_index,
            tier1_index_sha256,
            optional_peers,
            optional_packs,
        }
    }

    pub fn entries(&self) -> &[UnifiedSkillEntry] {
        &self.entries
    }

    pub fn user_skills(&self) -> Vec<&UnifiedSkillEntry> {
        self.entries
            .iter()
            .filter(|e| e.bucket == SkillSourceBucket::UserSkill)
            .collect()
    }

    pub fn user_global_materials(&self) -> Vec<&UnifiedSkillEntry> {
        self.entries
            .iter()
            .filter(|e| e.bucket == SkillSourceBucket::UserMaterial)
            .collect()
    }

    pub fn get(&self, skill_id: &str) -> Option<&UnifiedSkillEntry> {
        let trimmed = skill_id.trim();
        if let Some(exact) = self.entries.iter().find(|e| e.skill_id == trimmed) {
            return Some(exact);
        }
        if let Some(stripped) = trimmed.strip_prefix("host:") {
            if let Some(host_entry) = self
                .entries
                .iter()
                .find(|e| e.bucket == SkillSourceBucket::HostSkills && e.skill_id == stripped)
            {
                return Some(host_entry);
            }
        }
        let (canonical, is_legacy) = resolve_legacy_skill_alias(trimmed);
        if is_legacy {
            if let Some(entry) = self.entries.iter().find(|e| e.skill_id == canonical) {
                eprintln!(
                    "[plugin-host] warning: legacy skill slug '{trimmed}' resolved to canonical '{canonical}' (1-release compatibility alias)"
                );
                return Some(entry);
            }
        }
        None
    }

    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }

    pub fn catalog_sha256(&self) -> &str {
        &self.catalog_sha256
    }

    pub fn tier1_index_sha256(&self) -> &str {
        &self.tier1_index_sha256
    }

    pub fn render_zone1_tier1_index(&self) -> &str {
        &self.zone1_tier1_index
    }

    pub fn optional_packs(&self) -> Vec<OptionalJitPackManifest> {
        self.optional_packs
            .iter()
            .map(|p| p.manifest.clone())
            .collect()
    }

    /// Evaluates Zone-2 JIT activation for auto-discovered optional packs (`optional-packs/*/manifest.json`)
    /// using VI/EN `triggers` and `negative_keywords` guards (`EC-E15-10`).
    /// Never mutates Zone-1 `tier1_index_sha256`.
    pub fn evaluate_jit_optional_packs(
        &self,
        query: &str,
        explicit_include_pack_ids: &[&str],
    ) -> Vec<JitPackEvaluation> {
        let folded_query = fold_vietnamese_ascii(query);
        let mut results = Vec::with_capacity(self.optional_packs.len());

        for pack in &self.optional_packs {
            let explicit_opt_in = explicit_include_pack_ids
                .iter()
                .any(|id| id.trim() == pack.manifest.id);

            let mut matched_triggers: Vec<String> = pack
                .manifest
                .triggers
                .iter()
                .filter(|t| contains_folded_phrase(&folded_query, t))
                .cloned()
                .collect();
            let mut blocked_by: Vec<String> = pack
                .manifest
                .negative_keywords
                .iter()
                .filter(|nk| contains_folded_phrase(&folded_query, nk))
                .cloned()
                .collect();

            // Merge any extra triggers/negativeKeywords declared in plugin.json optionalPeers
            let peer_opt = self
                .optional_peers
                .iter()
                .find(|p| p.id == pack.manifest.id);
            if let Some(peer) = peer_opt {
                for t in &peer.triggers {
                    if contains_folded_phrase(&folded_query, t) && !matched_triggers.contains(t) {
                        matched_triggers.push(t.clone());
                    }
                }
                for nk in &peer.negative_keywords {
                    if contains_folded_phrase(&folded_query, nk) && !blocked_by.contains(nk) {
                        blocked_by.push(nk.clone());
                    }
                }
            }

            let effective_default_opt_in = effective_pack_default_opt_in(&pack.manifest, peer_opt);
            let active = if explicit_opt_in {
                true
            } else if !matched_triggers.is_empty() {
                let positive_score = matched_triggers.len().saturating_mul(3);
                let negative_score = blocked_by.len();
                positive_score > negative_score
            } else if !blocked_by.is_empty() {
                false
            } else {
                effective_default_opt_in
            };

            results.push(JitPackEvaluation {
                pack_id: pack.manifest.id.clone(),
                active,
                jit_injected: active,
                matched_triggers,
                blocked_by_negative_keywords: blocked_by,
                token_estimate: pack.jit_token_estimate,
                reference_paths: pack.reference_paths.clone(),
            });
        }
        results
    }

    /// Loads Zone-2 `SKILL.md` body for an auto-discovered optional JIT pack (`O_NOFOLLOW` + SHA-256 verified).
    pub fn load_optional_pack_body(&self, pack_id: &str) -> Result<String, UnifiedCatalogError> {
        let pack = self
            .optional_packs
            .iter()
            .find(|p| p.manifest.id == pack_id)
            .ok_or_else(|| UnifiedCatalogError::SkillNotFound(pack_id.to_string()))?;
        let body = read_confined_file_nofollow_bounded(&pack.pack_dir, &pack.skill_rel_path)?;
        let actual_sha = sha256_hex(body.as_bytes());
        if actual_sha != pack.skill_sha256 {
            return Err(UnifiedCatalogError::IntegrityMismatch {
                skill_id: pack_id.to_string(),
            });
        }
        scan_skill_markdown_safety(&pack.skill_rel_path, &body).map_err(|e| {
            UnifiedCatalogError::SafetyViolation {
                skill_id: pack_id.to_string(),
                reason: e.to_string(),
            }
        })?;
        Ok(body)
    }

    /// Loads a Tier-3 `references/*.md` doc inside an optional JIT pack (`O_NOFOLLOW` + path-jail).
    pub fn load_optional_pack_reference(
        &self,
        pack_id: &str,
        rel_ref_path: &str,
    ) -> Result<String, UnifiedCatalogError> {
        let pack = self
            .optional_packs
            .iter()
            .find(|p| p.manifest.id == pack_id)
            .ok_or_else(|| UnifiedCatalogError::SkillNotFound(pack_id.to_string()))?;
        if !rel_ref_path.starts_with("references/") || !rel_ref_path.ends_with(".md") {
            return Err(UnifiedCatalogError::PathTraversal(rel_ref_path.to_string()));
        }
        let content = read_confined_file_nofollow_bounded(&pack.pack_dir, rel_ref_path)?;
        scan_skill_markdown_safety(rel_ref_path, &content).map_err(|e| {
            UnifiedCatalogError::SafetyViolation {
                skill_id: format!("{pack_id}:{rel_ref_path}"),
                reason: e.to_string(),
            }
        })?;
        Ok(content)
    }

    /// Returns `optionalPeers` metadata combining `plugin.json` declarations and auto-discovered
    /// `optional-packs/*/manifest.json` packs with optional JIT trigger evaluation.
    pub fn optional_peers_metadata(
        &self,
        query: Option<&str>,
        explicit_include_pack_ids: &[&str],
    ) -> Vec<OptionalPeerCatalogMeta> {
        let evals = match query.map(str::trim).filter(|q| !q.is_empty()) {
            Some(q) => self.evaluate_jit_optional_packs(q, explicit_include_pack_ids),
            None => self
                .optional_packs
                .iter()
                .map(|p| {
                    let explicit_opt_in = explicit_include_pack_ids
                        .iter()
                        .any(|id| id.trim() == p.manifest.id);
                    let peer_opt = self
                        .optional_peers
                        .iter()
                        .find(|peer| peer.id == p.manifest.id);
                    let effective_default_opt_in =
                        effective_pack_default_opt_in(&p.manifest, peer_opt);
                    let active = explicit_opt_in || effective_default_opt_in;
                    JitPackEvaluation {
                        pack_id: p.manifest.id.clone(),
                        active,
                        jit_injected: active,
                        matched_triggers: Vec::new(),
                        blocked_by_negative_keywords: Vec::new(),
                        token_estimate: p.jit_token_estimate,
                        reference_paths: p.reference_paths.clone(),
                    }
                })
                .collect(),
        };
        let eval_by_id: HashMap<&str, &JitPackEvaluation> =
            evals.iter().map(|e| (e.pack_id.as_str(), e)).collect();

        let mut out = Vec::new();
        let mut seen = BTreeSet::new();

        for peer in &self.optional_peers {
            seen.insert(peer.id.clone());
            let pack = self
                .optional_packs
                .iter()
                .find(|p| p.manifest.id == peer.id);
            let eval = eval_by_id.get(peer.id.as_str()).copied();
            let governance_tier = peer.resolved_governance_tier();
            let explicit_opt_in = explicit_include_pack_ids
                .iter()
                .any(|id| id.trim() == peer.id);
            let aligned_default_opt_in = if governance_tier == GovernanceTier::OptInSpecialist {
                false
            } else {
                peer.default_opt_in || pack.is_some_and(|p| p.manifest.default_opt_in)
            };
            let active = eval.map(|e| e.active).unwrap_or(aligned_default_opt_in);
            let jit_injected = eval.map(|e| e.jit_injected).unwrap_or(false);
            let opt_in_enabled = explicit_opt_in || active;
            let cli_binary = peer
                .cli_binary
                .clone()
                .or_else(|| pack.and_then(|p| p.manifest.cli_binary.clone()));
            let version_pin = peer
                .version_pin
                .clone()
                .or_else(|| pack.and_then(|p| p.manifest.version_pin.clone()));
            let healthcheck_args = if peer.healthcheck_args.is_empty() {
                pack.map(|p| p.manifest.healthcheck_args.clone())
                    .unwrap_or_default()
            } else {
                peer.healthcheck_args.clone()
            };
            let fallback_label = pack.and_then(|p| p.manifest.fallback_label.as_deref());
            let peer_status = if governance_tier == GovernanceTier::ExternalCliPeer {
                cli_binary.as_deref().map(|bin| {
                    probe_external_cli_peer(
                        &peer.id,
                        bin,
                        version_pin.as_deref(),
                        &healthcheck_args,
                        fallback_label,
                    )
                })
            } else {
                None
            };
            out.push(OptionalPeerCatalogMeta {
                pack_id: peer.id.clone(),
                kind: peer.kind.clone(),
                governance_tier,
                active,
                jit_injected,
                default_opt_in: aligned_default_opt_in,
                opt_in_enabled,
                local_path: peer
                    .local_path
                    .clone()
                    .or_else(|| pack.map(|p| p.local_path.clone())),
                cli_binary,
                version_pin,
                peer_status,
                purpose: Some(peer.purpose.clone()),
                fallback: Some(peer.fallback.clone()),
                triggers: if peer.triggers.is_empty() {
                    pack.map(|p| p.manifest.triggers.clone())
                        .unwrap_or_default()
                } else {
                    peer.triggers.clone()
                },
                negative_keywords: if peer.negative_keywords.is_empty() {
                    pack.map(|p| p.manifest.negative_keywords.clone())
                        .unwrap_or_default()
                } else {
                    peer.negative_keywords.clone()
                },
                skill_sha256: pack.map(|p| p.skill_sha256.clone()),
                jit_token_estimate: pack.map(|p| p.jit_token_estimate),
                host_css_vars: if peer.id == "dashboard-design-upstream" {
                    DASHBOARD_DESIGN_HOST_CSS_VARS
                        .iter()
                        .map(|s| (*s).to_string())
                        .collect()
                } else {
                    Vec::new()
                },
            });
        }

        for pack in &self.optional_packs {
            if seen.contains(&pack.manifest.id) {
                continue;
            }
            let eval = eval_by_id.get(pack.manifest.id.as_str()).copied();
            let governance_tier = pack.manifest.resolved_governance_tier();
            let explicit_opt_in = explicit_include_pack_ids
                .iter()
                .any(|id| id.trim() == pack.manifest.id);
            let default_opt_in = if governance_tier == GovernanceTier::OptInSpecialist {
                false
            } else {
                pack.manifest.default_opt_in
            };
            let active = eval.map(|e| e.active).unwrap_or(default_opt_in);
            let opt_in_enabled = explicit_opt_in || active;
            let peer_status = if governance_tier == GovernanceTier::ExternalCliPeer {
                pack.manifest.cli_binary.as_deref().map(|bin| {
                    probe_external_cli_peer(
                        &pack.manifest.id,
                        bin,
                        pack.manifest.version_pin.as_deref(),
                        &pack.manifest.healthcheck_args,
                        pack.manifest.fallback_label.as_deref(),
                    )
                })
            } else {
                None
            };
            out.push(OptionalPeerCatalogMeta {
                pack_id: pack.manifest.id.clone(),
                kind: pack.manifest.kind.clone(),
                governance_tier,
                active,
                jit_injected: eval.map(|e| e.jit_injected).unwrap_or(false),
                default_opt_in,
                opt_in_enabled,
                local_path: Some(pack.local_path.clone()),
                cli_binary: pack.manifest.cli_binary.clone(),
                version_pin: pack.manifest.version_pin.clone(),
                peer_status,
                purpose: Some(pack.manifest.description.clone()),
                fallback: None,
                triggers: pack.manifest.triggers.clone(),
                negative_keywords: pack.manifest.negative_keywords.clone(),
                skill_sha256: Some(pack.skill_sha256.clone()),
                jit_token_estimate: Some(pack.jit_token_estimate),
                host_css_vars: if pack.manifest.id == "dashboard-design-upstream" {
                    DASHBOARD_DESIGN_HOST_CSS_VARS
                        .iter()
                        .map(|s| (*s).to_string())
                        .collect()
                } else {
                    Vec::new()
                },
            });
        }
        out
    }

    pub fn snapshot(&self) -> UnifiedSkillCatalogSnapshot {
        self.snapshot_with_optional_peers(None, &[])
    }

    pub fn snapshot_with_optional_peers(
        &self,
        query: Option<&str>,
        explicit_include_pack_ids: &[&str],
    ) -> UnifiedSkillCatalogSnapshot {
        if let Some(q) = query.map(str::trim).filter(|q| !q.is_empty()) {
            let mut snap = self.filter_snapshot(q);
            snap.optional_peers = self.optional_peers_metadata(Some(q), explicit_include_pack_ids);
            return snap;
        }
        let mut bucket_counts = BTreeMap::new();
        for b in [
            SkillSourceBucket::DesignCraft,
            SkillSourceBucket::HostSkills,
            SkillSourceBucket::UpstreamVerbatim,
            SkillSourceBucket::SqlitePlugin,
            SkillSourceBucket::LearnCard,
        ] {
            bucket_counts.insert(b, 0usize);
        }
        for entry in &self.entries {
            *bucket_counts.entry(entry.bucket).or_insert(0) += 1;
        }
        UnifiedSkillCatalogSnapshot {
            catalog_sha256: self.catalog_sha256.clone(),
            tier1_index_sha256: self.tier1_index_sha256.clone(),
            total_skills: self.entries.len(),
            bucket_counts,
            skills: self.entries.clone(),
            warnings: self.warnings.clone(),
            optional_peers: self.optional_peers_metadata(None, explicit_include_pack_ids),
        }
    }

    /// Filters catalog entries by multilingual VI/EN query while preserving deterministic catalog/Tier-1 index hashes.
    pub fn filter_snapshot(&self, query: &str) -> UnifiedSkillCatalogSnapshot {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return self.snapshot();
        }
        let matches = self.route_skills_multilingual(trimmed, self.entries.len().max(1));
        let mut skills = Vec::with_capacity(matches.len());
        let mut bucket_counts = BTreeMap::new();
        for b in [
            SkillSourceBucket::DesignCraft,
            SkillSourceBucket::HostSkills,
            SkillSourceBucket::UpstreamVerbatim,
            SkillSourceBucket::SqlitePlugin,
            SkillSourceBucket::LearnCard,
        ] {
            bucket_counts.insert(b, 0usize);
        }
        for m in matches {
            if let Some(entry) = self.get(&m.skill_id) {
                *bucket_counts.entry(entry.bucket).or_insert(0) += 1;
                skills.push(entry.clone());
            }
        }
        UnifiedSkillCatalogSnapshot {
            catalog_sha256: self.catalog_sha256.clone(),
            tier1_index_sha256: self.tier1_index_sha256.clone(),
            total_skills: skills.len(),
            bucket_counts,
            skills,
            warnings: self.warnings.clone(),
            optional_peers: self.optional_peers_metadata(Some(trimmed), &[]),
        }
    }

    /// Lazy Tier-2 `SKILL.md` loader enforcing stepwise `openat(O_NOFOLLOW)`, hardlink rejection,
    /// bounded `MAX_SKILL_BYTES` read, SHA-256 integrity verification against `entry.content_sha256`,
    /// and runtime markdown safety re-scan.
    pub fn load_tier2_skill_body(&self, skill_id: &str) -> Result<String, UnifiedCatalogError> {
        let entry = self
            .get(skill_id)
            .ok_or_else(|| UnifiedCatalogError::SkillNotFound(skill_id.to_string()))?;
        if let Some(ref inline) = entry.inline_body {
            scan_skill_markdown_safety(skill_id, inline).map_err(|e| {
                UnifiedCatalogError::SafetyViolation {
                    skill_id: skill_id.to_string(),
                    reason: e.to_string(),
                }
            })?;
            return Ok(inline.clone());
        }
        let root = entry
            .source_root
            .as_deref()
            .ok_or_else(|| UnifiedCatalogError::SkillNotFound(skill_id.to_string()))?;
        let rel = entry.skill_md_rel_path.as_deref().unwrap_or("SKILL.md");
        let body = read_confined_file_nofollow_bounded(root, rel)?;
        let actual_sha = sha256_hex(body.as_bytes());
        if actual_sha != entry.content_sha256 {
            return Err(UnifiedCatalogError::IntegrityMismatch {
                skill_id: skill_id.to_string(),
            });
        }
        scan_skill_markdown_safety(rel, &body).map_err(|e| {
            UnifiedCatalogError::SafetyViolation {
                skill_id: skill_id.to_string(),
                reason: e.to_string(),
            }
        })?;
        Ok(body)
    }

    /// Converts catalog entries into `spec_registry::skill_router::DynamicSkillEntry` items
    /// so `skill_router.rs` resolves from `UnifiedSkillCatalog` instead of a static table.
    pub fn to_dynamic_skill_entries(&self, target_slugs: &[String]) -> Vec<DynamicSkillEntry> {
        let resolved_targets: BTreeSet<String> = target_slugs
            .iter()
            .map(|s| {
                let (canon, _) = resolve_legacy_skill_alias(s);
                canon.to_string()
            })
            .collect();
        self.entries
            .iter()
            .map(|entry| {
                let tier2_body = if target_slugs.iter().any(|s| s.trim() == entry.skill_id)
                    || resolved_targets.contains(&entry.skill_id)
                {
                    self.load_tier2_skill_body(&entry.skill_id)
                        .unwrap_or_else(|_| entry.description.clone())
                } else {
                    String::new()
                };
                DynamicSkillEntry {
                    slug: entry.skill_id.clone(),
                    tier1_summary: entry.description.clone(),
                    tier2_body,
                }
            })
            .collect()
    }

    /// Converged routing helper: resolves skills through `UnifiedSkillCatalog` and compiles
    /// the cache-preserving 3-zone output via `CachePreservingSkillRouter`.
    pub fn route_via_skill_router(
        &self,
        cmd: &SkillRouteCommand,
    ) -> Result<SkillRouteOutcome, SsotLockError> {
        let auto_selected: Vec<String> = if cmd.requested_slugs.is_none() {
            self.route_skills_multilingual(&cmd.intent_summary, 5)
                .into_iter()
                .map(|m| m.skill_id)
                .collect()
        } else {
            Vec::new()
        };
        let target_slugs: Vec<String> = match &cmd.requested_slugs {
            Some(list) => list.clone(),
            None => auto_selected.clone(),
        };
        let dynamic_entries = self.to_dynamic_skill_entries(&target_slugs);
        CachePreservingSkillRouter::route_with_dynamic_catalog(
            cmd,
            &dynamic_entries,
            &auto_selected,
        )
    }

    /// Lazy Tier-3 `references/*.md` loader enforcing stepwise `openat(O_NOFOLLOW)`, hardlink rejection,
    /// bounded `MAX_SKILL_BYTES` read, and markdown safety re-scan.
    pub fn load_tier3_reference(
        &self,
        skill_id: &str,
        rel_ref_path: &str,
    ) -> Result<String, UnifiedCatalogError> {
        let entry = self
            .get(skill_id)
            .ok_or_else(|| UnifiedCatalogError::SkillNotFound(skill_id.to_string()))?;
        let root = entry
            .source_root
            .as_deref()
            .ok_or_else(|| UnifiedCatalogError::ReferenceNotFound(rel_ref_path.to_string()))?;
        if !rel_ref_path.starts_with("references/") || !rel_ref_path.ends_with(".md") {
            return Err(UnifiedCatalogError::PathTraversal(rel_ref_path.to_string()));
        }
        let content = read_confined_file_nofollow_bounded(root, rel_ref_path)?;
        scan_skill_markdown_safety(rel_ref_path, &content).map_err(|e| {
            UnifiedCatalogError::SafetyViolation {
                skill_id: format!("{skill_id}:{rel_ref_path}"),
                reason: e.to_string(),
            }
        })?;
        Ok(content)
    }

    /// Strips pasted code blocks (```` ```...``` ````) and attached document payloads (`@[File: ...]`,
    /// `@[Folder: ...]`) so BM25/keyword skill & lesson routers inspect the caller's primary directive
    /// rather than domain nouns inside long attached PRDs/documents.
    pub fn extract_routing_intent(raw_turn: &str) -> String {
        let mut out = String::with_capacity(raw_turn.len().min(600));
        let mut in_fence = false;
        for line in raw_turn.lines() {
            let trimmed = line.trim_start();
            if trimmed.starts_with("```") {
                in_fence = !in_fence;
                continue;
            }
            if in_fence {
                continue;
            }
            // Stop before attached file bodies once we already have the user's primary directive.
            if (trimmed.starts_with("@[File:") || trimmed.starts_with("@[Folder:"))
                && out.trim().chars().count() >= 12
            {
                if !out.is_empty() {
                    out.push('\n');
                }
                if let Some(first_bracket_end) = trimmed.find(']') {
                    out.push_str(&trimmed[..=first_bracket_end]);
                }
                break;
            }
            if (trimmed.starts_with("--- ") && trimmed.ends_with(" ---"))
                && out.trim().chars().count() >= 12
            {
                break;
            }
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(line);
            if out.chars().count() >= 480 {
                break;
            }
        }
        let cleaned = out.trim();
        if cleaned.is_empty() {
            raw_turn.chars().take(480).collect()
        } else {
            cleaned.chars().take(480).collect()
        }
    }

    /// Multilingual VI/EN BM25-style routing over all dynamically discovered skills,
    /// inferring deliverable kind from the query when omitted.
    pub fn route_skills_multilingual(
        &self,
        query: &str,
        max_results: usize,
    ) -> Vec<SkillMatchResult> {
        self.route_skills_for_deliverable(query, None, max_results)
    }

    /// Deliverable-aware multilingual VI/EN BM25-style routing with `positive_triggers`,
    /// `anti_triggers`, and `deliverable_kinds` conflict filtering/penalization.
    pub fn route_skills_for_deliverable(
        &self,
        query: &str,
        deliverable_kind: Option<&str>,
        max_results: usize,
    ) -> Vec<SkillMatchResult> {
        let routing_intent = Self::extract_routing_intent(query);
        let query_terms = expand_multilingual_query_terms(&routing_intent);
        if query_terms.is_empty() || self.entries.is_empty() || max_results == 0 {
            return Vec::new();
        }
        let folded_query = fold_vietnamese_ascii(&routing_intent);
        let resolved_kind = deliverable_kind
            .and_then(normalize_deliverable_kind)
            .or_else(|| infer_deliverable_kind_from_query(&folded_query));

        // Precompute document token bags & document frequencies for BM25
        let n_docs = self.entries.len() as f64;
        let mut doc_tokens: Vec<(Vec<String>, BTreeSet<String>)> =
            Vec::with_capacity(self.entries.len());
        let mut df: HashMap<String, usize> = HashMap::new();
        let mut total_len = 0usize;

        for entry in &self.entries {
            let mut bag = Vec::new();
            let id_toks = tokenize_folded(&entry.skill_id);
            bag.extend(id_toks.iter().cloned());
            bag.extend(id_toks);

            let mut unique_tag_toks = BTreeSet::new();
            for tag in &entry.tags {
                for tok in tokenize_folded(tag) {
                    unique_tag_toks.insert(tok);
                }
            }
            for tok in &unique_tag_toks {
                bag.push(tok.clone());
                bag.push(tok.clone());
            }

            let mut unique_pos_toks = BTreeSet::new();
            for trig in &entry.positive_triggers {
                for tok in tokenize_folded(trig) {
                    unique_pos_toks.insert(tok);
                }
            }
            bag.extend(unique_pos_toks);

            if let Some(ref pg) = entry.primary_goal {
                bag.extend(tokenize_folded(pg));
            }
            bag.extend(tokenize_folded(&entry.description));

            total_len += bag.len().max(1);
            let unique: BTreeSet<String> = bag.iter().cloned().collect();
            for t in &unique {
                *df.entry(t.clone()).or_insert(0) += 1;
            }
            doc_tokens.push((bag, unique));
        }
        let avgdl = (total_len as f64 / n_docs).max(1.0);
        let k1 = 1.5_f64;
        let b = 0.75_f64;

        let unique_query: BTreeSet<String> = query_terms.into_iter().collect();
        let mut scored: Vec<SkillMatchResult> = Vec::new();

        for (idx, entry) in self.entries.iter().enumerate() {
            // Exclude skills whose explicit deliverable_kinds conflict with the resolved target kind.
            let mut kind_affinity_boost = 0.0_f64;
            if let Some(target_kind) = resolved_kind {
                if !entry.deliverable_kinds.is_empty() {
                    let is_all = entry
                        .deliverable_kinds
                        .iter()
                        .any(|k| k.eq_ignore_ascii_case("all"));
                    let is_exact = entry
                        .deliverable_kinds
                        .iter()
                        .any(|k| normalize_deliverable_kind(k) == Some(target_kind));
                    if !is_all && !is_exact {
                        continue;
                    }
                    if is_exact && !is_all {
                        kind_affinity_boost = 2.0;
                    }
                }
            }

            // Strong negative penalty / exclusion when anti_triggers match the query.
            let anti_hits = entry
                .anti_triggers
                .iter()
                .filter(|anti| contains_folded_phrase(&folded_query, anti))
                .count();
            if anti_hits > 0 {
                continue;
            }

            let (ref bag, _) = doc_tokens[idx];
            let dl = bag.len().max(1) as f64;
            let mut tf_map: HashMap<&str, usize> = HashMap::new();
            for tok in bag {
                *tf_map.entry(tok.as_str()).or_insert(0) += 1;
            }
            let mut score = 0.0_f64;
            let mut matched = Vec::new();
            for qt in &unique_query {
                let tf = *tf_map.get(qt.as_str()).unwrap_or(&0) as f64;
                if tf > 0.0 {
                    let doc_freq = *df.get(qt).unwrap_or(&1) as f64;
                    let idf = ((n_docs - doc_freq + 0.5) / (doc_freq + 0.5) + 1.0).ln();
                    let denom = tf + k1 * (1.0 - b + b * (dl / avgdl));
                    score += idf * ((tf * (k1 + 1.0)) / denom);
                    matched.push(qt.clone());
                }
            }

            let mut pos_hits = 0usize;
            for trig in &entry.positive_triggers {
                if contains_folded_phrase(&folded_query, trig) {
                    pos_hits += 1;
                    let folded_trig = fold_vietnamese_ascii(trig);
                    if !matched.contains(&folded_trig) {
                        matched.push(folded_trig);
                    }
                }
            }
            if pos_hits > 0 {
                score += (pos_hits.min(4) as f64) * 2.5;
            }
            if score >= 1.2 || pos_hits > 0 {
                score += kind_affinity_boost;
                scored.push(SkillMatchResult {
                    skill_id: entry.skill_id.clone(),
                    bucket: entry.bucket,
                    score,
                    matched_terms: matched,
                });
            }
        }

        scored.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.skill_id.cmp(&b.skill_id))
        });
        scored.truncate(max_results);
        scored
    }
}

fn normalize_deliverable_kind(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "deck" | "slide" | "slides" | "presentation" | "stageshow" | "pitch_deck"
        | "pitch-deck" => Some("deck"),
        "website" | "web" | "landing" | "editorial" | "showcase" | "marketing" => Some("website"),
        "app" | "saas" | "dashboard" | "webapp" | "web_app" | "web-app" | "crm" | "admin" => {
            Some("app")
        }
        _ => None,
    }
}

fn infer_deliverable_kind_from_query(folded_query: &str) -> Option<&'static str> {
    let is_deck = [
        "pitch deck",
        "slide deck",
        "keynote",
        "powerpoint",
        "thuyet trinh",
        "trinh chieu",
        "stageshow",
        "16:9 slide",
    ]
    .iter()
    .any(|p| contains_folded_phrase(folded_query, p))
        || (contains_folded_phrase(folded_query, "deck")
            && !contains_folded_phrase(folded_query, "website")
            && !contains_folded_phrase(folded_query, "landing"));

    let is_website = [
        "website",
        "landing page",
        "landing",
        "observatory",
        "editorial showcase",
        "portfolio",
        "trang web",
        "trang gioi thieu",
    ]
    .iter()
    .any(|p| contains_folded_phrase(folded_query, p));

    let is_app = [
        "saas",
        "crm",
        "admin panel",
        "web app",
        "dashboard app",
        "bang dieu khien",
        "operational dashboard",
        "ung dung",
    ]
    .iter()
    .any(|p| contains_folded_phrase(folded_query, p));

    if is_website && !is_deck {
        Some("website")
    } else if is_deck && !is_website {
        Some("deck")
    } else if is_app && !is_website && !is_deck {
        Some("app")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(|p| p.parent())
            .expect("plugin-host lives in crates/plugin-host")
            .to_path_buf()
    }

    #[test]
    fn discovers_all_three_disk_buckets_and_routes_vietnamese_intents() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "local-default", None);
        let snap = catalog.snapshot();
        assert_eq!(snap.catalog_sha256.len(), 64);
        assert_eq!(snap.tier1_index_sha256.len(), 64);
        assert!(
            *snap
                .bucket_counts
                .get(&SkillSourceBucket::HostSkills)
                .unwrap_or(&0)
                >= 3
        );
        assert!(
            *snap
                .bucket_counts
                .get(&SkillSourceBucket::DesignCraft)
                .unwrap_or(&0)
                >= 20
        );
        assert!(
            *snap
                .bucket_counts
                .get(&SkillSourceBucket::UpstreamVerbatim)
                .unwrap_or(&0)
                >= 1
        );

        let vi_chart =
            catalog.route_skills_multilingual("Tạo biểu đồ doanh thu kể chuyện dữ liệu cho CEO", 5);
        let ids: Vec<&str> = vi_chart.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            ids.contains(&"data-viz-storyteller"),
            "Vietnamese chart intent must match data-viz-storyteller, got {ids:?}"
        );

        let vi_dash = catalog.route_skills_multilingual("Thiết kế bảng điều khiển KPI", 5);
        let dash_ids: Vec<&str> = vi_dash.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            dash_ids.contains(&"dashboard-design") || dash_ids.contains(&"dashboard-ux"),
            "Vietnamese dashboard intent must match dashboard-design or dashboard-ux, got {dash_ids:?}"
        );

        // Tier-3 lazy reference loading & path traversal rejection
        let arc = catalog
            .load_tier3_reference("data-viz-storyteller", "references/storytelling-arc.md")
            .expect("load Tier-3 storytelling-arc.md");
        assert!(arc.contains("AI Lens Strip"));
        assert!(catalog
            .load_tier3_reference("data-viz-storyteller", "../SKILL.md")
            .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn isolates_corrupt_skill_and_blocks_symlink_reference_escape() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().expect("tempdir");
        let host_dir = tmp.path().join("packages/host-skills");
        let good_dir = host_dir.join("good-skill");
        let bad_dir = host_dir.join("corrupt-skill");
        std::fs::create_dir_all(good_dir.join("references")).unwrap();
        std::fs::create_dir_all(&bad_dir).unwrap();
        std::fs::write(
            good_dir.join("SKILL.md"),
            "---\nname: good-skill\nversion: 1.0.0\ndescription: Clean valid skill.\nrisk_tier: 1\n---\n# Good\n",
        )
        .unwrap();
        std::fs::write(bad_dir.join("SKILL.md"), "NOT VALID YAML FRONTMATTER").unwrap();
        let outside = tmp.path().join("outside-secret.md");
        std::fs::write(&outside, "SECRET").unwrap();
        symlink(&outside, good_dir.join("references/leak.md")).unwrap();

        let catalog = UnifiedSkillCatalog::discover(tmp.path(), None, "local-default", None);
        assert!(catalog.get("good-skill").is_some());
        assert!(catalog.get("corrupt-skill").is_none());
        assert!(!catalog.warnings().is_empty());
        assert!(matches!(
            catalog.load_tier3_reference("good-skill", "references/leak.md"),
            Err(UnifiedCatalogError::SymlinkRejected(_))
        ));

        // Hardlink rejection (nlink != 1)
        let hardlink_target = tmp.path().join("hardlink-source.md");
        std::fs::write(&hardlink_target, "# Hardlink source\n").unwrap();
        std::fs::hard_link(&hardlink_target, good_dir.join("references/hardlink.md")).unwrap();
        assert!(matches!(
            catalog.load_tier3_reference("good-skill", "references/hardlink.md"),
            Err(UnifiedCatalogError::HardlinkRejected(_))
        ));

        // Oversized file rejection (> MAX_SKILL_BYTES)
        let huge = "# Huge\n".to_string() + &"a".repeat(MAX_SKILL_BYTES + 128);
        std::fs::write(good_dir.join("references/huge.md"), huge).unwrap();
        assert!(matches!(
            catalog.load_tier3_reference("good-skill", "references/huge.md"),
            Err(UnifiedCatalogError::FileTooLarge { .. })
        ));

        // Tier-2 SHA-256 tamper detection
        std::fs::write(
            good_dir.join("SKILL.md"),
            "---\nname: good-skill\nversion: 1.0.0\ndescription: Tampered body.\nrisk_tier: 1\n---\n# Tampered\n",
        )
        .unwrap();
        assert!(matches!(
            catalog.load_tier2_skill_body("good-skill"),
            Err(UnifiedCatalogError::IntegrityMismatch { .. })
        ));
    }

    #[test]
    fn enforces_actual_tier1_token_budget_with_warning_and_no_refs_bloat() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let up_dir = tmp
            .path()
            .join("packages/builtin-skills/upstream-skills/verbose-skill");
        std::fs::create_dir_all(up_dir.join("references")).unwrap();
        let long_desc = "operational telemetry insight storytelling metric ".repeat(30);
        std::fs::write(
            up_dir.join("SKILL.md"),
            format!(
                "---\nname: verbose-skill\nversion: 1.0.0\ndescription: {long_desc}\n---\n# Body\n"
            ),
        )
        .unwrap();
        std::fs::write(up_dir.join("references/extra.md"), "# Extra\n").unwrap();

        let catalog = UnifiedSkillCatalog::discover(tmp.path(), None, "local-default", None);
        let entry = catalog
            .get("verbose-skill")
            .expect("discovered verbose-skill");
        assert!(entry.tier1_token_estimate <= MAX_TIER1_SKILL_TOKENS);
        assert!(catalog
            .warnings()
            .iter()
            .any(|w| w.contains("verbose-skill") && w.contains("truncated cleanly")));
        let rendered = catalog.render_zone1_tier1_index();
        assert!(
            !rendered.contains("refs=["),
            "Tier-1 index must not bloat with refs=[...]"
        );
        for line in rendered.lines().skip(1) {
            assert!(
                estimate_token_count(line) <= MAX_TIER1_SKILL_TOKENS,
                "Rendered Tier-1 line exceeded 100 tokens: {line}"
            );
        }
    }

    #[test]
    fn discovers_v20_user_skills_and_v42_user_global_materials_keeping_tier1_sha_invariant() {
        let db_dir = tempfile::tempdir().expect("db tempdir");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            db_dir.path().join(".cowok-design/cowok-design.sqlite3"),
            db_dir.path(),
        ))
        .expect("open wal");
        let mut conn = pool.connection().expect("conn");

        let before =
            UnifiedSkillCatalog::discover(&workspace_root(), Some(&conn), "tenant-17-2", None);
        let baseline_tier1_sha = before.tier1_index_sha256().to_string();

        conn.execute(
            "INSERT INTO user_skill_registry (
                id, tenant_id, project_id, skill_slug, repo_source_url, header_tokens,
                security_scan_verdict, license_classification, skill_md_path, created_at
             ) VALUES ('us-1', 'tenant-17-2', NULL, 'acme-brand-kit', 'https://github.com/acme/kit', 42,
                       'PASS', 'ADOPT_PRIOR_ART', 'user-skills/acme-brand-kit/SKILL.md', 1700000000000)",
            [],
        )
        .expect("insert user_skill_registry");

        crate::material_vault::upsert_user_global_material(
            &mut conn,
            &crate::material_vault::UpsertUserGlobalMaterialInput {
                tenant_id: "tenant-17-2".to_string(),
                owner_user_id: "u-1".to_string(),
                slug: "neon-bento-glow".to_string(),
                title: "Neon Bento Glow".to_string(),
                plain_description: "Reusable glow + lift preset".to_string(),
                prompt_term: "neon bento glow".to_string(),
                material_kind: crate::material_vault::MaterialKind::FxCombo,
                fx_channel: crate::material_vault::MaterialFxChannel::Combo,
                allowed_contexts: vec!["card".to_string()],
                payload: serde_json::json!({ "fxIds": ["reveal-up", "glow-border"] }),
                source_project_id: None,
            },
        )
        .expect("insert user_global_material");

        let after =
            UnifiedSkillCatalog::discover(&workspace_root(), Some(&conn), "tenant-17-2", None);
        assert_eq!(
            after.tier1_index_sha256(),
            baseline_tier1_sha,
            "Zone-1 tier1_index_sha256 must remain byte-invariant after V20/V42 user inserts"
        );
        assert!(after.get("user-skill:acme-brand-kit").is_some());
        assert!(after.get("user-material:neon-bento-glow").is_some());
        assert_eq!(after.user_skills().len(), 1);
        assert_eq!(after.user_global_materials().len(), 1);

        let other_tenant =
            UnifiedSkillCatalog::discover(&workspace_root(), Some(&conn), "tenant-other", None);
        assert!(other_tenant.user_skills().is_empty());
        assert!(other_tenant.user_global_materials().is_empty());
    }

    #[test]
    fn zone1_tier1_sha256_is_invariant_to_learn_cards_and_sqlite_plugins() {
        let db_dir = tempfile::tempdir().expect("db tempdir");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            db_dir.path().join(".cowok-design/cowok-design.sqlite3"),
            db_dir.path(),
        ))
        .expect("open wal");
        let conn = pool.connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, name, slug, workspace_root, product_brief, status, created_at, updated_at)
             VALUES ('proj-z1', 'tenant-z1', 'Proj Z1', 'proj-z1', '.', '', 'ACTIVE', 1763960000000, 1763960000000)",
            [],
        )
        .expect("seed project");

        let before = UnifiedSkillCatalog::discover(
            &workspace_root(),
            Some(&conn),
            "tenant-z1",
            Some("proj-z1"),
        );
        let baseline_tier1_sha = before.tier1_index_sha256().to_string();
        let baseline_tier1_index = before.render_zone1_tier1_index().to_string();

        conn.execute(
            "INSERT INTO skill_plugins (id, tenant_id, project_id, plugin_slug, version, lifecycle_state, source_type, source_repo_url, manifest_json, updated_at)
             VALUES ('plg-z1', 'tenant-z1', 'proj-z1', 'custom-z1-plugin', '1.0.0', 'ACTIVE', 'local', 'local://z1', '{\"description\":\"Dynamic plugin\"}', 1763960000001)",
            [],
        )
        .expect("insert skill_plugin");
        conn.execute(
            "INSERT INTO knowledge_cards (id, tenant_id, project_id, category, title, content, content_sha256, source_evidence, status, created_at)
             VALUES ('kc-z1', 'tenant-z1', 'proj-z1', 'RULE', 'Zone 1 purity rule', 'Never invalidate Zone 1 cache.', ?1, 'ev', 'ACCEPTED', 1763960000002)",
            params!["a".repeat(64)],
        )
        .expect("insert learn card");

        let after = UnifiedSkillCatalog::discover(
            &workspace_root(),
            Some(&conn),
            "tenant-z1",
            Some("proj-z1"),
        );
        assert_eq!(after.tier1_index_sha256(), baseline_tier1_sha);
        assert_eq!(after.render_zone1_tier1_index(), baseline_tier1_index);
        assert_ne!(after.catalog_sha256(), before.catalog_sha256());
        assert!(after.get("learn:kc-z1").is_some());
        assert!(after.get("plugin:custom-z1-plugin").is_some());
    }

    #[test]
    fn routes_motion_shader_and_creative_website_intents_into_top_five() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-4", None);
        let vi_matches = catalog.route_skills_multilingual(
            "Thiết kế website sáng tạo có hiệu ứng chuyển động mượt mà khi cuộn trang, shader kính mờ và 3D",
            5,
        );
        let vi_ids: Vec<&str> = vi_matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            vi_ids.contains(&"parametric-motion-choreography"),
            "expected parametric-motion-choreography in top-5 VI matches, got {vi_ids:?}"
        );
        assert!(
            vi_ids.contains(&"surface-shader-fx"),
            "expected surface-shader-fx in top-5 VI matches, got {vi_ids:?}"
        );

        let en_matches = catalog.route_skills_multilingual(
            "Build an editorial creative website with spring scroll transition, WebGL GLSL shader and glassmorphism fx",
            5,
        );
        let en_ids: Vec<&str> = en_matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            en_ids.contains(&"parametric-motion-choreography"),
            "expected parametric-motion-choreography in top-5 EN matches, got {en_ids:?}"
        );
        assert!(
            en_ids.contains(&"surface-shader-fx"),
            "expected surface-shader-fx in top-5 EN matches, got {en_ids:?}"
        );
    }

    #[test]
    fn routes_alpine_glass_webgl_website_without_stageshow_or_dashboard() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let query = "Alpine Glass WebGL observatory website with frosted refraction optics, blur particles, telemetry comparison matrix, and refined aesthetic polish";
        let matches = catalog.route_skills_multilingual(query, 5);
        let ids: Vec<&str> = matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            ids.contains(&"surface-shader-fx"),
            "expected surface-shader-fx, got {ids:?}"
        );
        assert!(
            ids.contains(&"data-viz-storyteller"),
            "expected data-viz-storyteller, got {ids:?}"
        );
        assert!(
            ids.contains(&"impeccable-polish"),
            "expected impeccable-polish, got {ids:?}"
        );
        assert!(
            !ids.contains(&"stageshow-slide"),
            "stageshow-slide must not match Alpine Glass WebGL Website, got {ids:?}"
        );
        assert!(
            !ids.contains(&"dashboard-ux"),
            "dashboard-ux must not match editorial observatory website, got {ids:?}"
        );

        let explicit_web = catalog.route_skills_for_deliverable(query, Some("website"), 5);
        let web_ids: Vec<&str> = explicit_web.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(!web_ids.contains(&"stageshow-slide"));
    }

    #[test]
    fn routes_b2b_saas_crm_to_dashboard_ux_without_stageshow() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let matches = catalog.route_skills_for_deliverable(
            "Build a B2B SaaS CRM operational workspace with KPI metric lines, filterable data table, and detail drawer",
            Some("app"),
            5,
        );
        let ids: Vec<&str> = matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            ids.contains(&"dashboard-ux"),
            "expected dashboard-ux for B2B SaaS CRM, got {ids:?}"
        );
        assert!(
            !ids.contains(&"stageshow-slide"),
            "stageshow-slide must be excluded from B2B SaaS CRM, got {ids:?}"
        );
    }

    #[test]
    fn routes_pitch_deck_to_stageshow_slide_without_dashboard_ux() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let matches = catalog.route_skills_multilingual(
            "Create a Series A executive pitch deck with 16:9 keynote slides and milestone storyboard",
            5,
        );
        let ids: Vec<&str> = matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            ids.contains(&"stageshow-slide"),
            "expected stageshow-slide for pitch deck, got {ids:?}"
        );
        assert!(
            !ids.contains(&"dashboard-ux"),
            "dashboard-ux must be excluded from pitch deck, got {ids:?}"
        );
    }

    #[test]
    fn routes_vietnamese_chart_prompt_to_data_viz_storyteller_without_stageshow() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let matches = catalog.route_skills_multilingual(
            "Tạo biểu đồ so sánh số liệu telemetry doanh thu theo quý bằng SVG",
            5,
        );
        let ids: Vec<&str> = matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            ids.contains(&"data-viz-storyteller"),
            "expected data-viz-storyteller, got {ids:?}"
        );
        assert!(!ids.contains(&"stageshow-slide"));
    }

    #[test]
    fn explicit_deliverable_kind_overrides_and_isolates_deck_vs_website() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let web = catalog.route_skills_for_deliverable(
            "Executive telemetry showcase with motion transitions",
            Some("website"),
            5,
        );
        let web_ids: Vec<&str> = web.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(!web_ids.contains(&"stageshow-slide"));
        assert!(!web_ids.contains(&"dashboard-ux"));

        let deck = catalog.route_skills_for_deliverable(
            "Executive telemetry presentation storyboard",
            Some("deck"),
            5,
        );
        let deck_ids: Vec<&str> = deck.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            deck_ids.contains(&"stageshow-slide"),
            "expected stageshow-slide when deliverable_kind=deck, got {deck_ids:?}"
        );
    }

    #[test]
    fn all_24_design_craft_skills_expose_frontmatter_v2_and_art_direction_principles() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-17-10", None);
        let dc_skills: Vec<&UnifiedSkillEntry> = catalog
            .entries()
            .iter()
            .filter(|e| e.bucket == SkillSourceBucket::DesignCraft)
            .collect();
        assert_eq!(dc_skills.len(), 24, "expected 24 design-craft skills");
        for entry in dc_skills {
            assert!(
                entry.primary_goal.is_some(),
                "{} missing primary_goal",
                entry.skill_id
            );
            assert!(
                !entry.deliverable_kinds.is_empty(),
                "{} missing deliverable_kinds",
                entry.skill_id
            );
            assert!(
                (8..=13).contains(&entry.tags.len()),
                "{} expected 8..=13 tags (incl. category), got {}",
                entry.skill_id,
                entry.tags.len()
            );
            let raw_skill = entry
                .source_root
                .as_ref()
                .map(|r| std::fs::read_to_string(r.join("SKILL.md")).expect("read SKILL.md"))
                .expect("source_root");
            let fm = parse_and_validate_skill_frontmatter(&raw_skill)
                .expect("frontmatter v2 must pass validator");
            assert!(
                (8..=12).contains(&fm.tags.len()),
                "{} raw YAML frontmatter expected 8..=12 tags, got {}",
                entry.skill_id,
                fm.tags.len()
            );
            assert!(
                !entry.positive_triggers.is_empty(),
                "{} missing positive_triggers",
                entry.skill_id
            );
            assert!(
                !entry.anti_triggers.is_empty(),
                "{} missing anti_triggers",
                entry.skill_id
            );
        }
        for skill_id in ["creative-direction", "surface-shader-fx"] {
            let body = catalog
                .load_tier2_skill_body(skill_id)
                .expect("load tier2 body");
            assert!(
                body.contains("## Universal Art Direction Principles (Domain-Agnostic)"),
                "{skill_id} missing Universal Art Direction Principles section"
            );
        }
    }

    #[test]
    fn extract_routing_intent_strips_attached_prd_and_prioritizes_map_userflow() {
        let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "local-default", None);
        let prompt = "tôi muốn thiết kế một ứng dụng về video studio với các tính năng như file mô tả đính kèm, hãy phân tích và tiến hành thiết kế ứng dụng và luồng người dùng.\n\n@[File: mvp-prd-flowops-studio-v2.md]\nMotion Synthesis, Keyframe Generation, Speed Ramping, Flipbook Animatic Preview, Optical Flow.";
        let intent = UnifiedSkillCatalog::extract_routing_intent(prompt);
        assert!(
            !intent.contains("Speed Ramping"),
            "PRD attachment body must not leak into routing intent: {intent}"
        );
        let matches = catalog.route_skills_for_deliverable(prompt, None, 5);
        let top_ids: Vec<&str> = matches.iter().map(|m| m.skill_id.as_str()).collect();
        assert!(
            top_ids.contains(&"map-userflow") || top_ids.contains(&"sketch-monochrome"),
            "Expected app userflow/sketch skills in top matches, got: {top_ids:?}"
        );
        assert!(
            !top_ids.contains(&"motion-hyperframes"),
            "motion-hyperframes must not hijack app userflow prompt: {top_ids:?}"
        );
    }
}
