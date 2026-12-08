//! Default built-in plugin mount for the standalone `design-craft` 4-pillar repo.
//! Validates `plugin.json`, upstream REA `optionalPeers`, 11 Builder + 7 QC tools,
//! 6 agent contracts (including read-only `design-auditor`), and agentskills.io
//! `<= 100`-token `SKILL.md` frontmatter caps.

// @story 08.6
// @implements AC-01, AC-04, AC-05, AC-06

use crate::lifecycle::parse_semver_strict;
use crate::models::SkillManifest;
use crate::registry::SkillRegistry;
use crate::repackager::security_scanner::scan_skill_markdown_safety;
use crate::unified_catalog::{OptionalJitPackManifest, MAX_SKILL_BYTES};
use crate::validator::{
    parse_and_validate_skill_frontmatter, FrontmatterMetadata, ValidationError,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use thiserror::Error;

pub const DESIGN_CRAFT_PLUGIN_NAME: &str = "design-craft";
pub const DESIGN_CRAFT_SPEC_STANDARD: &str = "agentskills.io/v1";
pub const DESIGN_CRAFT_HOST_ID: &str = "cowok-design";
pub const DESIGN_CRAFT_RELATIVE_DIR: &str = "packages/design-craft";
pub const CANONICAL_DESIGN_CRAFT_RELATIVE_DIR: &str = "packages/design-craft";

pub const REQUIRED_BUILDER_TOOLS: &[&str] = &[
    "de-phase-router",
    "de-intake",
    "de-scan-sketch",
    "de-tokens-oklch",
    "de-brand-preview",
    "de-extract-contract",
    "de-patch-dom",
    "de-catalog-lookup",
    "de-compile-motion",
    "de-lock-spine",
    "de-emit-make-it-yours",
];

pub const REQUIRED_QC_AUDIT_TOOLS: &[&str] = &[
    "qc-a11y-contrast",
    "qc-anti-slop-linter",
    "qc-layout-overflow",
    "qc-chart-and-data",
    "qc-spec-parity",
    "qc-popular-coverage",
    "qc-live-motion",
];

pub const REQUIRED_AGENTS: &[&str] = &[
    "design-orchestrator",
    "flow-architect",
    "brand-stylist",
    "creative-motion-agent",
    "ui-crafter",
    "design-auditor",
];

pub const REQUIRED_HOST_UPGRADE_KEYS: &[&str] =
    &["de-tokens-oklch", "de-patch-dom", "qc-layout-overflow"];

#[derive(Debug, Error)]
pub enum DefaultMountError {
    #[error("design-craft bundle directory not found at {0}")]
    BundleNotFound(PathBuf),
    #[error("symlink rejected under Zero-Trust mount policy: {0}")]
    SymlinkRejected(PathBuf),
    #[error("hardlink rejected under Zero-Trust mount policy (nlink != 1): {0}")]
    HardlinkRejected(PathBuf),
    #[error("asset file exceeds {max_bytes} byte ceiling: {path}")]
    FileTooLarge { path: PathBuf, max_bytes: usize },
    #[error("I/O error reading {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("invalid plugin.json manifest: {0}")]
    InvalidManifest(String),
    #[error("invalid optionalPeers configuration: {0}")]
    InvalidOptionalPeer(String),
    #[error("missing required asset: {0}")]
    MissingAsset(String),
    #[error("agent contract violation: {0}")]
    AgentContractViolation(String),
    #[error("SKILL.md validation failed for {path}: {source}")]
    SkillValidation {
        path: String,
        #[source]
        source: ValidationError,
    },
    #[error("SKILL.md safety scan failed for {path}: {reason}")]
    SkillSafety { path: String, reason: String },
    #[error("air-gapped isolation (COWOK_AIRGAPPED=1) blocked outbound lookup: {0}")]
    AirgappedBlocked(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum GovernanceTier {
    #[serde(
        rename = "CORE_FORGE_ABSORBED",
        alias = "core_forge_absorbed",
        alias = "CoreForgeAbsorbed"
    )]
    CoreForgeAbsorbed,
    #[serde(
        rename = "EXTERNAL_CLI_PEER",
        alias = "external_cli_peer",
        alias = "ExternalCliPeer"
    )]
    ExternalCliPeer,
    #[serde(
        rename = "OPT_IN_SPECIALIST",
        alias = "opt_in_specialist",
        alias = "OptInSpecialist"
    )]
    OptInSpecialist,
}

impl GovernanceTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::CoreForgeAbsorbed => "CORE_FORGE_ABSORBED",
            Self::ExternalCliPeer => "EXTERNAL_CLI_PEER",
            Self::OptInSpecialist => "OPT_IN_SPECIALIST",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPeerProbeStatus {
    pub cli_binary: String,
    pub version_pin: String,
    pub status: String,
    pub available: bool,
    pub fallback_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_label: Option<String>,
    #[serde(default)]
    pub airgapped: bool,
}

pub fn is_airgapped_env() -> bool {
    std::env::var("COWOK_AIRGAPPED")
        .ok()
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
}

pub fn check_external_lookup_allowed(url: &str, airgapped: bool) -> Result<(), DefaultMountError> {
    if airgapped || is_airgapped_env() {
        return Err(DefaultMountError::AirgappedBlocked(url.to_string()));
    }
    Ok(())
}

fn contains_shell_metachar(value: &str) -> bool {
    value.bytes().any(|b| {
        matches!(
            b,
            b';' | b'&' | b'|' | b'$' | b'`' | b'(' | b')' | b'<' | b'>' | b'\n' | b'\r' | b'\0'
        )
    })
}

fn is_shell_wrapper_binary(bin: &str) -> bool {
    let lower = bin.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "sh" | "bash" | "zsh" | "dash" | "ash" | "fish" | "cmd" | "cmd.exe" | "powershell" | "pwsh"
    )
}

pub fn validate_cli_binary_and_args(
    peer_id: &str,
    cli_binary: &str,
    version_pin: Option<&str>,
    args: &[String],
) -> Result<(), DefaultMountError> {
    let bin = cli_binary.trim();
    if bin.is_empty()
        || bin.len() > 64
        || bin.contains('/')
        || bin.contains('\\')
        || bin.contains("..")
        || bin.chars().any(char::is_whitespace)
        || contains_shell_metachar(bin)
        || is_shell_wrapper_binary(bin)
        || !bin
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{peer_id} unsafe or invalid cliBinary '{cli_binary}'"
        )));
    }
    if let Some(pin) = version_pin {
        let trimmed_pin = pin.trim();
        if trimmed_pin.is_empty()
            || trimmed_pin.len() > 32
            || contains_shell_metachar(trimmed_pin)
            || !trimmed_pin
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'+'))
        {
            return Err(DefaultMountError::InvalidOptionalPeer(format!(
                "{peer_id} invalid versionPin '{pin}'"
            )));
        }
    }
    for arg in args {
        let trimmed = arg.trim();
        if trimmed.is_empty()
            || trimmed.len() > 64
            || contains_shell_metachar(trimmed)
            || matches!(
                trimmed.to_ascii_lowercase().as_str(),
                "-c" | "/c" | "-command"
            )
        {
            return Err(DefaultMountError::InvalidOptionalPeer(format!(
                "{peer_id} unsafe healthcheckArg '{arg}'"
            )));
        }
    }
    Ok(())
}

pub fn default_peer_fallback_label(cli_binary: &str) -> String {
    format!("{cli_binary} CLI missing — using CSS/DOM storyboard fallback")
}

/// Probes an external CLI peer strictly via argv-only `Command::new(cli_binary)` (`0` `sh -c`).
/// Never performs outbound network lookups; surfaces deterministic fallback status when missing.
pub fn probe_external_cli_peer_with_airgapped(
    peer_id: &str,
    cli_binary: &str,
    version_pin: Option<&str>,
    healthcheck_args: &[String],
    fallback_label: Option<&str>,
    airgapped: bool,
) -> ExternalPeerProbeStatus {
    let pin = version_pin.unwrap_or("unpinned").trim().to_string();
    let fallback_text = fallback_label
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| default_peer_fallback_label(cli_binary));

    if validate_cli_binary_and_args(peer_id, cli_binary, version_pin, healthcheck_args).is_err() {
        return ExternalPeerProbeStatus {
            cli_binary: cli_binary.to_string(),
            version_pin: pin,
            status: "missing".to_string(),
            available: false,
            fallback_active: true,
            fallback_label: Some(fallback_text),
            airgapped,
        };
    }

    let args: Vec<&str> = if healthcheck_args.is_empty() {
        vec!["--version"]
    } else {
        healthcheck_args.iter().map(String::as_str).collect()
    };

    const PEER_PROBE_TIMEOUT_MS: u64 = 1_500;
    const MAX_PEER_PROBE_OUTPUT_BYTES: u64 = 8 * 1024;

    let mut cmd = std::process::Command::new(cli_binary.trim());
    cmd.args(args)
        .env_clear()
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    if let Some(path_val) = std::env::var_os("PATH") {
        cmd.env("PATH", path_val);
    }

    let (available, detected_version) = match cmd.spawn() {
        Ok(mut child) => {
            let started = std::time::Instant::now();
            let timeout = std::time::Duration::from_millis(PEER_PROBE_TIMEOUT_MS);
            let mut exited_ok = false;
            loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        exited_ok = status.success();
                        break;
                    }
                    Ok(None) => {
                        if started.elapsed() >= timeout {
                            let _ = child.kill();
                            let _ = child.wait();
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(15));
                    }
                    Err(_) => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                }
            }
            if exited_ok {
                use std::io::Read as _;
                let mut stdout_buf = Vec::new();
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout
                        .by_ref()
                        .take(MAX_PEER_PROBE_OUTPUT_BYTES)
                        .read_to_end(&mut stdout_buf);
                }
                let mut stderr_buf = Vec::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr
                        .by_ref()
                        .take(MAX_PEER_PROBE_OUTPUT_BYTES)
                        .read_to_end(&mut stderr_buf);
                }
                let out_str = String::from_utf8_lossy(&stdout_buf);
                let err_str = String::from_utf8_lossy(&stderr_buf);
                let first_non_empty = out_str
                    .lines()
                    .chain(err_str.lines())
                    .map(str::trim)
                    .find(|line| !line.is_empty());
                match first_non_empty {
                    Some(ver_line) => {
                        let cleaned: String = ver_line
                            .chars()
                            .filter(|c| !c.is_control())
                            .take(128)
                            .collect();
                        if cleaned.is_empty() {
                            (false, None)
                        } else {
                            (true, Some(cleaned))
                        }
                    }
                    None => (false, None),
                }
            } else {
                (false, None)
            }
        }
        Err(_) => (false, None),
    };

    ExternalPeerProbeStatus {
        cli_binary: cli_binary.trim().to_string(),
        version_pin: detected_version.unwrap_or(pin),
        status: if available {
            "available".to_string()
        } else {
            "missing".to_string()
        },
        available,
        fallback_active: !available,
        fallback_label: if available { None } else { Some(fallback_text) },
        airgapped,
    }
}

pub fn probe_external_cli_peer(
    peer_id: &str,
    cli_binary: &str,
    version_pin: Option<&str>,
    healthcheck_args: &[String],
    fallback_label: Option<&str>,
) -> ExternalPeerProbeStatus {
    probe_external_cli_peer_with_airgapped(
        peer_id,
        cli_binary,
        version_pin,
        healthcheck_args,
        fallback_label,
        is_airgapped_env(),
    )
}

fn deserialize_null_default_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalPeerSpec {
    pub id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governance_tier: Option<GovernanceTier>,
    #[serde(
        default,
        deserialize_with = "deserialize_null_default_string",
        skip_serializing_if = "String::is_empty"
    )]
    pub repo_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license_spdx: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install_hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_binary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version_pin: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub healthcheck_args: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub triggers: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub negative_keywords: Vec<String>,
    #[serde(default)]
    pub default_opt_in: bool,
    pub purpose: String,
    pub fallback: String,
}

impl OptionalPeerSpec {
    pub fn repo_url_opt(&self) -> Option<&str> {
        let trimmed = self.repo_url.trim();
        (!trimmed.is_empty()).then_some(trimmed)
    }

    pub fn is_local_jit_pack(&self) -> bool {
        matches!(self.kind.as_str(), "local-jit-pack" | "opt-in-specialist")
    }

    pub fn is_external_cli_peer(&self) -> bool {
        self.kind == "external-cli-peer"
    }

    pub fn is_opt_in_specialist(&self) -> bool {
        self.kind == "opt-in-specialist"
            || self.resolved_governance_tier() == GovernanceTier::OptInSpecialist
    }

    pub fn resolved_governance_tier(&self) -> GovernanceTier {
        if let Some(tier) = self.governance_tier {
            return tier;
        }
        match self.kind.as_str() {
            "external-cli-peer" | "upstream-github-mcp" => GovernanceTier::ExternalCliPeer,
            "opt-in-specialist" | "upstream-github-skill" | "upstream-git" => {
                GovernanceTier::OptInSpecialist
            }
            "local-jit-pack" if self.id == "sceneview-web" => GovernanceTier::OptInSpecialist,
            _ => GovernanceTier::CoreForgeAbsorbed,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignCraftCapabilities {
    pub builder_tools: Vec<String>,
    pub qc_audit_tools: Vec<String>,
    pub host_upgrade_map: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignCraftPluginManifest {
    pub name: String,
    pub version: String,
    pub spec_standard: String,
    pub description: String,
    pub default_for_hosts: Vec<String>,
    #[serde(rename = "readinessSkillMap", alias = "phaseSkillMap")]
    pub readiness_skill_map: BTreeMap<String, Vec<String>>,
    #[serde(
        default,
        rename = "legacyAliases",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub legacy_aliases: BTreeMap<String, String>,
    pub optional_peers: Vec<OptionalPeerSpec>,
    pub capabilities: DesignCraftCapabilities,
    pub agents: Vec<String>,
    pub mcp_server: String,
}

impl DesignCraftPluginManifest {
    /// Compatibility accessor returning `readiness_skill_map`.
    pub fn phase_skill_map(&self) -> &BTreeMap<String, Vec<String>> {
        &self.readiness_skill_map
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountedSkillSummary {
    pub name: String,
    pub relative_path: String,
    pub tokens: usize,
    pub bytes: usize,
    pub sha256: String,
}

#[derive(Debug)]
pub struct DesignCraftDefaultMount {
    pub bundle_dir: PathBuf,
    pub manifest: DesignCraftPluginManifest,
    pub skills: Vec<MountedSkillSummary>,
    pub registry: SkillRegistry,
    pub bundle_fingerprint_sha256: String,
    pub default_enabled: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct AgentFrontmatter {
    name: String,
    role: String,
    product_write_allowed: bool,
    #[serde(default)]
    write_scope: Vec<String>,
    read_only: bool,
}

fn is_valid_agent_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_valid_github_repo_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://github.com/") else {
        return false;
    };
    let mut parts = rest.split('/');
    let (Some(owner), Some(repo), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let valid_seg = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    };
    valid_seg(owner) && valid_seg(repo)
}

fn extract_bounded_yaml_frontmatter(raw: &str) -> Option<&str> {
    let content = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let after_open = content
        .strip_prefix("---\r\n")
        .or_else(|| content.strip_prefix("---\n"))?;
    let mut offset = 0usize;
    for segment in after_open.split_inclusive('\n') {
        let line_no_nl = segment.strip_suffix('\n').unwrap_or(segment);
        let line = line_no_nl.strip_suffix('\r').unwrap_or(line_no_nl);
        if line == "---" {
            return Some(after_open[..offset].trim());
        }
        offset += segment.len();
    }
    if after_open[offset..].trim_end_matches('\r') == "---" {
        return Some(after_open[..offset].trim());
    }
    None
}

fn verify_confined_dir_no_symlink(
    base_dir: &Path,
    canonical_base_dir: &Path,
    rel: &str,
) -> Result<Option<PathBuf>, DefaultMountError> {
    if rel.is_empty() || rel.contains('\\') {
        return Err(DefaultMountError::InvalidManifest(format!(
            "unsafe relative directory path '{rel}'"
        )));
    }
    let mut cursor = base_dir.to_path_buf();
    let mut count = 0usize;
    for comp in Path::new(rel).components() {
        match comp {
            std::path::Component::Normal(seg) => {
                count += 1;
                cursor.push(seg);
                let meta = match std::fs::symlink_metadata(&cursor) {
                    Ok(m) => m,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                    Err(source) => {
                        return Err(DefaultMountError::Io {
                            path: cursor,
                            source,
                        })
                    }
                };
                if meta.file_type().is_symlink() {
                    return Err(DefaultMountError::SymlinkRejected(cursor));
                }
            }
            _ => {
                return Err(DefaultMountError::InvalidManifest(format!(
                    "unsafe relative directory path '{rel}'"
                )));
            }
        }
    }
    if count == 0 {
        return Err(DefaultMountError::InvalidManifest(format!(
            "unsafe relative directory path '{rel}'"
        )));
    }
    let meta = std::fs::symlink_metadata(&cursor).map_err(|source| DefaultMountError::Io {
        path: cursor.clone(),
        source,
    })?;
    if !meta.is_dir() {
        return Ok(None);
    }
    let canonical = std::fs::canonicalize(&cursor).map_err(|source| DefaultMountError::Io {
        path: cursor.clone(),
        source,
    })?;
    if !canonical.starts_with(canonical_base_dir) {
        return Err(DefaultMountError::SymlinkRejected(cursor));
    }
    Ok(Some(cursor))
}

fn verify_confined_no_symlink(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    rel: &str,
) -> Result<PathBuf, DefaultMountError> {
    if rel.is_empty() || rel.contains('\\') {
        return Err(DefaultMountError::InvalidManifest(format!(
            "unsafe relative asset path '{rel}'"
        )));
    }
    let mut cursor = bundle_dir.to_path_buf();
    let mut component_count = 0usize;
    for comp in Path::new(rel).components() {
        match comp {
            std::path::Component::Normal(seg) => {
                component_count += 1;
                cursor.push(seg);
                let meta = match std::fs::symlink_metadata(&cursor) {
                    Ok(m) => m,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                        return Err(DefaultMountError::MissingAsset(rel.to_string()));
                    }
                    Err(source) => {
                        return Err(DefaultMountError::Io {
                            path: cursor,
                            source,
                        });
                    }
                };
                if meta.file_type().is_symlink() {
                    return Err(DefaultMountError::SymlinkRejected(cursor));
                }
            }
            _ => {
                return Err(DefaultMountError::InvalidManifest(format!(
                    "unsafe relative asset path '{rel}'"
                )));
            }
        }
    }
    if component_count == 0 {
        return Err(DefaultMountError::InvalidManifest(format!(
            "unsafe relative asset path '{rel}'"
        )));
    }
    let final_meta =
        std::fs::symlink_metadata(&cursor).map_err(|source| DefaultMountError::Io {
            path: cursor.clone(),
            source,
        })?;
    if !final_meta.is_file() {
        return Err(DefaultMountError::MissingAsset(rel.to_string()));
    }
    let canonical_abs = std::fs::canonicalize(&cursor).map_err(|source| DefaultMountError::Io {
        path: cursor.clone(),
        source,
    })?;
    if !canonical_abs.starts_with(canonical_bundle_dir) {
        return Err(DefaultMountError::SymlinkRejected(cursor));
    }
    Ok(cursor)
}

fn read_confined_file(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    rel: &str,
) -> Result<String, DefaultMountError> {
    let abs = verify_confined_no_symlink(bundle_dir, canonical_bundle_dir, rel)?;
    read_file_no_follow(&abs)
}

fn read_file_no_follow(path: &Path) -> Result<String, DefaultMountError> {
    use std::io::Read;
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let file = opts.open(path).map_err(|source| DefaultMountError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let meta = file.metadata().map_err(|source| DefaultMountError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    if !meta.file_type().is_file() {
        return Err(DefaultMountError::Io {
            path: path.to_path_buf(),
            source: std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "non-regular file rejected under Zero-Trust mount policy",
            ),
        });
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 {
            return Err(DefaultMountError::HardlinkRejected(path.to_path_buf()));
        }
    }
    if meta.len() > MAX_SKILL_BYTES as u64 {
        return Err(DefaultMountError::FileTooLarge {
            path: path.to_path_buf(),
            max_bytes: MAX_SKILL_BYTES,
        });
    }
    let mut bytes = Vec::with_capacity((meta.len() as usize).min(MAX_SKILL_BYTES));
    file.take((MAX_SKILL_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|source| DefaultMountError::Io {
            path: path.to_path_buf(),
            source,
        })?;
    if bytes.len() > MAX_SKILL_BYTES {
        return Err(DefaultMountError::FileTooLarge {
            path: path.to_path_buf(),
            max_bytes: MAX_SKILL_BYTES,
        });
    }
    String::from_utf8(bytes).map_err(|e| DefaultMountError::Io {
        path: path.to_path_buf(),
        source: std::io::Error::new(std::io::ErrorKind::InvalidData, e),
    })
}

fn validate_manifest_contract(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    manifest: &DesignCraftPluginManifest,
) -> Result<BTreeSet<String>, DefaultMountError> {
    if manifest.name != DESIGN_CRAFT_PLUGIN_NAME {
        return Err(DefaultMountError::InvalidManifest(format!(
            "expected name '{}', found '{}'",
            DESIGN_CRAFT_PLUGIN_NAME, manifest.name
        )));
    }
    parse_semver_strict(&manifest.version).map_err(|e| {
        DefaultMountError::InvalidManifest(format!("invalid semver '{}': {e}", manifest.version))
    })?;
    if manifest.spec_standard != DESIGN_CRAFT_SPEC_STANDARD {
        return Err(DefaultMountError::InvalidManifest(format!(
            "expected specStandard '{}', found '{}'",
            DESIGN_CRAFT_SPEC_STANDARD, manifest.spec_standard
        )));
    }
    if !manifest
        .default_for_hosts
        .iter()
        .any(|h| h == DESIGN_CRAFT_HOST_ID)
    {
        return Err(DefaultMountError::InvalidManifest(format!(
            "defaultForHosts must include '{}'",
            DESIGN_CRAFT_HOST_ID
        )));
    }
    validate_capabilities(&manifest.capabilities)?;
    let mut hashed_assets = BTreeSet::new();
    let peer_assets =
        validate_optional_peers(bundle_dir, canonical_bundle_dir, &manifest.optional_peers)?;
    hashed_assets.extend(peer_assets);
    let agent_assets = validate_agents(bundle_dir, canonical_bundle_dir, &manifest.agents)?;
    hashed_assets.extend(agent_assets);
    let core_assets = validate_core_assets(bundle_dir, canonical_bundle_dir, manifest)?;
    hashed_assets.extend(core_assets);
    Ok(hashed_assets)
}

fn validate_capabilities(caps: &DesignCraftCapabilities) -> Result<(), DefaultMountError> {
    let builders: BTreeSet<&str> = caps.builder_tools.iter().map(String::as_str).collect();
    for required in REQUIRED_BUILDER_TOOLS {
        if !builders.contains(required) {
            return Err(DefaultMountError::InvalidManifest(format!(
                "missing required builder tool '{required}'"
            )));
        }
    }
    let qc_tools: BTreeSet<&str> = caps.qc_audit_tools.iter().map(String::as_str).collect();
    for required in REQUIRED_QC_AUDIT_TOOLS {
        if !qc_tools.contains(required) {
            return Err(DefaultMountError::InvalidManifest(format!(
                "missing required qcAuditTool '{required}'"
            )));
        }
    }
    for key in REQUIRED_HOST_UPGRADE_KEYS {
        if !caps.host_upgrade_map.contains_key(*key) {
            return Err(DefaultMountError::InvalidManifest(format!(
                "hostUpgradeMap missing required native upgrade entry '{key}'"
            )));
        }
    }
    Ok(())
}

fn validate_optional_repo_url_if_present(
    peer_id: &str,
    repo_url: &str,
) -> Result<(), DefaultMountError> {
    let trimmed = repo_url.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if !trimmed.starts_with("https://")
        || trimmed.contains("..")
        || contains_shell_metachar(trimmed)
        || trimmed.chars().any(char::is_whitespace)
    {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{peer_id} repoUrl must be a safe https:// URL without traversal, found '{repo_url}'"
        )));
    }
    Ok(())
}

fn validate_confined_optional_pack_dir(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    peer: &OptionalPeerSpec,
    raw_local: &str,
    allowed_kinds: &[&str],
) -> Result<Vec<String>, DefaultMountError> {
    if raw_local.contains("..") || raw_local.starts_with('/') || raw_local.contains('\\') {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{} localPath '{}' violates confinement rules",
            peer.id, raw_local
        )));
    }
    let Some(_pack_dir) = verify_confined_dir_no_symlink(
        bundle_dir,
        canonical_bundle_dir,
        raw_local,
    )
    .map_err(|err| match err {
        DefaultMountError::InvalidManifest(msg) => DefaultMountError::InvalidOptionalPeer(msg),
        other => other,
    })?
    else {
        return Err(DefaultMountError::MissingAsset(format!("{raw_local}/")));
    };
    let trimmed_local = raw_local.trim_end_matches('/');
    let manifest_rel = format!("{trimmed_local}/manifest.json");
    let manifest_raw = read_confined_file(bundle_dir, canonical_bundle_dir, &manifest_rel)?;
    let pack_manifest: OptionalJitPackManifest =
        serde_json::from_str(&manifest_raw).map_err(|e| {
            DefaultMountError::InvalidOptionalPeer(format!(
                "{} invalid {manifest_rel}: {e}",
                peer.id
            ))
        })?;
    if pack_manifest.id != peer.id {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{} manifest id mismatch: expected '{}', found '{}'",
            peer.id, peer.id, pack_manifest.id
        )));
    }
    if !allowed_kinds.contains(&pack_manifest.kind.as_str()) {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{} manifest kind '{}' is not permitted (expected {:?})",
            peer.id, pack_manifest.kind, allowed_kinds
        )));
    }
    if (peer.resolved_governance_tier() == GovernanceTier::OptInSpecialist
        || pack_manifest.resolved_governance_tier() == GovernanceTier::OptInSpecialist
        || pack_manifest.kind == "opt-in-specialist")
        && pack_manifest.default_opt_in
    {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{} (OPT_IN_SPECIALIST) manifest must keep defaultOptIn: false",
            peer.id
        )));
    }
    let skill_entry = {
        let s = pack_manifest.skill_entry.trim();
        if s.is_empty() {
            "SKILL.md"
        } else {
            s
        }
    };
    if skill_entry.starts_with('/') || skill_entry.contains("..") || skill_entry.contains('\\') {
        return Err(DefaultMountError::InvalidOptionalPeer(format!(
            "{} unsafe skillEntry '{}'",
            peer.id, skill_entry
        )));
    }
    let skill_rel = format!("{trimmed_local}/{skill_entry}");
    let skill_raw = read_confined_file(bundle_dir, canonical_bundle_dir, &skill_rel)?;
    parse_and_validate_skill_frontmatter(&skill_raw).map_err(|source| {
        DefaultMountError::SkillValidation {
            path: skill_rel.clone(),
            source,
        }
    })?;
    scan_skill_markdown_safety(&skill_rel, &skill_raw).map_err(|e| {
        DefaultMountError::SkillSafety {
            path: skill_rel.clone(),
            reason: e.to_string(),
        }
    })?;
    let mut validated_assets = vec![manifest_rel, skill_rel];
    for ref_entry in &pack_manifest.reference_paths {
        let trimmed_ref = ref_entry.trim();
        if trimmed_ref.is_empty()
            || trimmed_ref.starts_with('/')
            || trimmed_ref.contains("..")
            || trimmed_ref.contains('\\')
            || !trimmed_ref.starts_with("references/")
            || !trimmed_ref.ends_with(".md")
        {
            return Err(DefaultMountError::InvalidOptionalPeer(format!(
                "{} unsafe referencePath '{}'",
                peer.id, ref_entry
            )));
        }
        let ref_rel = format!("{trimmed_local}/{trimmed_ref}");
        let ref_raw = read_confined_file(bundle_dir, canonical_bundle_dir, &ref_rel)?;
        scan_skill_markdown_safety(&ref_rel, &ref_raw).map_err(|e| {
            DefaultMountError::SkillSafety {
                path: ref_rel.clone(),
                reason: e.to_string(),
            }
        })?;
        validated_assets.push(ref_rel);
    }
    Ok(validated_assets)
}

fn validate_optional_peers(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    peers: &[OptionalPeerSpec],
) -> Result<Vec<String>, DefaultMountError> {
    if !peers.iter().any(|p| p.id == "rea-upstream") {
        return Err(DefaultMountError::InvalidOptionalPeer(
            "optionalPeers must declare 'rea-upstream'".to_string(),
        ));
    }

    let mut seen_ids = BTreeSet::new();
    let mut validated_assets = Vec::with_capacity(peers.len());

    for peer in peers {
        if peer.id.trim().is_empty() || !seen_ids.insert(peer.id.as_str()) {
            return Err(DefaultMountError::InvalidOptionalPeer(format!(
                "duplicate or empty optionalPeer id '{}'",
                peer.id
            )));
        }
        if let Some(cli_bin) = peer.cli_binary.as_deref() {
            validate_cli_binary_and_args(
                &peer.id,
                cli_bin,
                peer.version_pin.as_deref(),
                &peer.healthcheck_args,
            )?;
        }

        match peer.kind.as_str() {
            "upstream-github-mcp" | "upstream-github-skill" => {
                if peer.id == "rea-upstream" && peer.kind != "upstream-github-mcp" {
                    return Err(DefaultMountError::InvalidOptionalPeer(format!(
                        "rea-upstream kind must be 'upstream-github-mcp', found '{}'",
                        peer.kind
                    )));
                }
                if !is_valid_github_repo_url(&peer.repo_url) {
                    return Err(DefaultMountError::InvalidOptionalPeer(format!(
                        "{} repoUrl must match https://github.com/<owner>/<repo>, found '{}'",
                        peer.id, peer.repo_url
                    )));
                }
                if let Some(sha) = peer.commit_sha.as_deref() {
                    if !crate::capability_enforcer::is_valid_lowercase_git_sha40(sha) {
                        return Err(DefaultMountError::InvalidOptionalPeer(format!(
                            "{} commitSha must be a lowercase 40-char hex Git SHA, found '{sha}'",
                            peer.id
                        )));
                    }
                }
                if let Some(spdx) = peer.license_spdx.as_deref() {
                    if spdx.trim().is_empty() || spdx.len() > 64 {
                        return Err(DefaultMountError::InvalidOptionalPeer(format!(
                            "{} licenseSpdx must be a non-empty SPDX identifier",
                            peer.id
                        )));
                    }
                }
                if let Some(hint) = &peer.install_hint {
                    let expected = format!("git clone {}", peer.repo_url);
                    if hint != &expected {
                        return Err(DefaultMountError::InvalidOptionalPeer(format!(
                            "{} installHint must equal '{expected}', found '{hint}'",
                            peer.id
                        )));
                    }
                }
            }
            "upstream-git" => {
                if !peer.repo_url.starts_with("https://") || peer.repo_url.contains("..") {
                    return Err(DefaultMountError::InvalidOptionalPeer(format!(
                        "{} repoUrl must be an https:// git URL, found '{}'",
                        peer.id, peer.repo_url
                    )));
                }
                if let Some(hint) = &peer.install_hint {
                    let expected = format!("git clone {}", peer.repo_url);
                    if hint != &expected {
                        return Err(DefaultMountError::InvalidOptionalPeer(format!(
                            "{} installHint must equal '{expected}', found '{hint}'",
                            peer.id
                        )));
                    }
                }
            }
            "external-cli-peer" => {
                let cli_bin = peer
                    .cli_binary
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        DefaultMountError::InvalidOptionalPeer(format!(
                            "{} (external-cli-peer) must declare cliBinary",
                            peer.id
                        ))
                    })?;
                validate_cli_binary_and_args(
                    &peer.id,
                    cli_bin,
                    peer.version_pin.as_deref(),
                    &peer.healthcheck_args,
                )?;
                validate_optional_repo_url_if_present(&peer.id, &peer.repo_url)?;
                if let Some(raw_local) = peer
                    .local_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let assets = validate_confined_optional_pack_dir(
                        bundle_dir,
                        canonical_bundle_dir,
                        peer,
                        raw_local,
                        &["external-cli-peer", "local-jit-pack"],
                    )?;
                    validated_assets.extend(assets);
                }
            }
            "local-jit-pack" | "opt-in-specialist" => {
                if (peer.kind == "opt-in-specialist"
                    || peer.resolved_governance_tier() == GovernanceTier::OptInSpecialist)
                    && peer.default_opt_in
                {
                    return Err(DefaultMountError::InvalidOptionalPeer(format!(
                        "{} (OPT_IN_SPECIALIST) must keep defaultOptIn: false",
                        peer.id
                    )));
                }
                validate_optional_repo_url_if_present(&peer.id, &peer.repo_url)?;
                let raw_local = peer
                    .local_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        DefaultMountError::InvalidOptionalPeer(format!(
                            "{} ({}) must declare a non-empty localPath",
                            peer.id, peer.kind
                        ))
                    })?;
                let assets = validate_confined_optional_pack_dir(
                    bundle_dir,
                    canonical_bundle_dir,
                    peer,
                    raw_local,
                    &["local-jit-pack", "opt-in-specialist"],
                )?;
                validated_assets.extend(assets);
            }
            other => {
                return Err(DefaultMountError::InvalidOptionalPeer(format!(
                    "{} has unsupported optionalPeer kind '{other}'",
                    peer.id
                )));
            }
        }

        verify_confined_no_symlink(bundle_dir, canonical_bundle_dir, &peer.fallback).map_err(
            |err| match err {
                DefaultMountError::InvalidManifest(msg) => {
                    DefaultMountError::InvalidOptionalPeer(msg)
                }
                other => other,
            },
        )?;
        validated_assets.push(peer.fallback.clone());
    }

    Ok(validated_assets)
}

fn validate_agents(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    agents: &[String],
) -> Result<Vec<String>, DefaultMountError> {
    let declared: BTreeSet<&str> = agents.iter().map(String::as_str).collect();
    for req in REQUIRED_AGENTS {
        if !declared.contains(req) {
            return Err(DefaultMountError::AgentContractViolation(format!(
                "missing required agent '{req}' in plugin.json"
            )));
        }
    }
    let mut agent_rels = Vec::with_capacity(declared.len());
    for agent_name in declared {
        if !is_valid_agent_name(agent_name) {
            return Err(DefaultMountError::AgentContractViolation(format!(
                "invalid agent name '{agent_name}' (must match ^[a-z0-9-]+$)"
            )));
        }
        let rel = format!("agents/{agent_name}.md");
        let content = read_confined_file(bundle_dir, canonical_bundle_dir, &rel)?;
        scan_skill_markdown_safety(&rel, &content).map_err(|e| DefaultMountError::SkillSafety {
            path: rel.clone(),
            reason: e.to_string(),
        })?;
        let yaml = extract_bounded_yaml_frontmatter(&content).ok_or_else(|| {
            DefaultMountError::AgentContractViolation(format!(
                "{rel} must start with bounded YAML frontmatter (--- ... ---)"
            ))
        })?;
        let fm: AgentFrontmatter = serde_yaml::from_str(yaml).map_err(|e| {
            DefaultMountError::AgentContractViolation(format!(
                "invalid YAML frontmatter in {rel}: {e}"
            ))
        })?;
        if fm.name != agent_name || fm.role.trim().is_empty() {
            return Err(DefaultMountError::AgentContractViolation(format!(
                "{rel} frontmatter name/role mismatch for '{agent_name}'"
            )));
        }
        if agent_name == "design-auditor"
            && (fm.product_write_allowed || !fm.read_only || !fm.write_scope.is_empty())
        {
            return Err(DefaultMountError::AgentContractViolation(
                "design-auditor frontmatter must enforce product_write_allowed: false, read_only: true, and write_scope: []"
                    .to_string(),
            ));
        }
        agent_rels.push(rel);
    }
    Ok(agent_rels)
}

fn validate_core_assets(
    bundle_dir: &Path,
    canonical_bundle_dir: &Path,
    manifest: &DesignCraftPluginManifest,
) -> Result<Vec<String>, DefaultMountError> {
    let required_files = [
        manifest.mcp_server.as_str(),
        "flows/cognitive-progressive.yaml",
        "bin/design-craft.mjs",
        "engine/path-jail.mjs",
        "engine/builder-tools.mjs",
        "engine/qc-tools.mjs",
        "catalogs/popular-components.fe.json",
        "catalogs/popular-components.deck.json",
        "catalogs/reference-archetypes.json",
        "catalogs/domain-blueprints.json",
        "rubrics/design-qc-rubric.json",
    ];
    let mut validated = Vec::with_capacity(required_files.len());
    for rel in required_files {
        verify_confined_no_symlink(bundle_dir, canonical_bundle_dir, rel)?;
        validated.push(rel.to_string());
    }
    Ok(validated)
}

fn collect_skill_files(
    dir: &Path,
    canonical_root: &Path,
    acc: &mut Vec<PathBuf>,
) -> Result<(), DefaultMountError> {
    let dir_meta = std::fs::symlink_metadata(dir).map_err(|source| DefaultMountError::Io {
        path: dir.to_path_buf(),
        source,
    })?;
    if dir_meta.file_type().is_symlink() {
        return Err(DefaultMountError::SymlinkRejected(dir.to_path_buf()));
    }
    let canonical_dir = std::fs::canonicalize(dir).map_err(|source| DefaultMountError::Io {
        path: dir.to_path_buf(),
        source,
    })?;
    if !canonical_dir.starts_with(canonical_root) {
        return Err(DefaultMountError::SymlinkRejected(dir.to_path_buf()));
    }
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|source| DefaultMountError::Io {
            path: dir.to_path_buf(),
            source,
        })?
        .flatten()
        .map(|e| e.path())
        .collect();
    entries.sort();
    for entry in entries {
        let meta = std::fs::symlink_metadata(&entry).map_err(|source| DefaultMountError::Io {
            path: entry.clone(),
            source,
        })?;
        if meta.file_type().is_symlink() {
            return Err(DefaultMountError::SymlinkRejected(entry));
        }
        if meta.is_dir() {
            collect_skill_files(&entry, canonical_root, acc)?;
        } else if meta.is_file() && entry.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
            let canonical_entry =
                std::fs::canonicalize(&entry).map_err(|source| DefaultMountError::Io {
                    path: entry.clone(),
                    source,
                })?;
            if !canonical_entry.starts_with(canonical_root) {
                return Err(DefaultMountError::SymlinkRejected(entry));
            }
            acc.push(entry);
        }
    }
    Ok(())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn to_skill_manifest(meta: &FrontmatterMetadata) -> SkillManifest {
    SkillManifest {
        name: meta.name.clone(),
        version: meta.version.clone().unwrap_or_else(|| "1.0.0".to_string()),
        description: meta.description.clone(),
        entry_point: meta
            .entry_point
            .clone()
            .unwrap_or_else(|| "SKILL.md".to_string()),
        capabilities_required: meta.capabilities_required.clone(),
        risk_tier: meta.risk_tier.unwrap_or(1),
        parameters: None,
        tags: meta.tags.clone(),
        prompt_overview: None,
    }
}

fn mount_skill_entries(
    skill_entries: Vec<(String, PathBuf)>,
    registry: &mut SkillRegistry,
    skills: &mut Vec<MountedSkillSummary>,
    bundle_hasher: &mut Sha256,
) -> Result<(), DefaultMountError> {
    let mut seen_names = BTreeSet::new();
    for (rel, file_path) in skill_entries {
        let raw = read_file_no_follow(&file_path)?;
        let meta = parse_and_validate_skill_frontmatter(&raw).map_err(|source| {
            DefaultMountError::SkillValidation {
                path: rel.clone(),
                source,
            }
        })?;
        scan_skill_markdown_safety(&rel, &raw).map_err(|e| DefaultMountError::SkillSafety {
            path: rel.clone(),
            reason: e.to_string(),
        })?;
        if !seen_names.insert(meta.name.clone()) {
            continue;
        }
        let digest = sha256_hex(raw.as_bytes());
        bundle_hasher.update(rel.as_bytes());
        bundle_hasher.update(b"\0");
        bundle_hasher.update(digest.as_bytes());
        bundle_hasher.update(b"\n");
        registry.register_with_hash(to_skill_manifest(&meta), Some(digest.clone()));
        skills.push(MountedSkillSummary {
            name: meta.name,
            relative_path: rel,
            tokens: meta.tokens,
            bytes: meta.bytes,
            sha256: digest,
        });
    }
    Ok(())
}

/// Mounts and validates `packages/design-craft` as the default
/// built-in plugin repository for `cowok-design`.
pub fn mount_default_design_craft_plugin(
    repo_root: &Path,
) -> Result<DesignCraftDefaultMount, DefaultMountError> {
    mount_design_craft_bundle_at(repo_root, DESIGN_CRAFT_RELATIVE_DIR)
}

/// Mounts `packages/design-craft` (canonical `ADR-009` path).
pub fn mount_canonical_or_default_design_craft_plugin(
    repo_root: &Path,
) -> Result<DesignCraftDefaultMount, DefaultMountError> {
    mount_design_craft_bundle_at(repo_root, CANONICAL_DESIGN_CRAFT_RELATIVE_DIR)
}

/// Mounts and validates a `design-craft` bundle at `bundle_rel_dir` beneath `repo_root`,
/// enforcing `plugin.json`, `optionalPeers`, read-only `design-auditor`, core assets,
/// `<= 100`-token `SKILL.md` frontmatter, and `readinessSkillMap` parity.
pub fn mount_design_craft_bundle_at(
    repo_root: &Path,
    bundle_rel_dir: &str,
) -> Result<DesignCraftDefaultMount, DefaultMountError> {
    let canonical_repo_root = std::fs::canonicalize(repo_root)
        .map_err(|_| DefaultMountError::BundleNotFound(repo_root.join(bundle_rel_dir)))?;
    let Some(bundle_dir) =
        verify_confined_dir_no_symlink(repo_root, &canonical_repo_root, bundle_rel_dir)?
    else {
        return Err(DefaultMountError::BundleNotFound(
            repo_root.join(bundle_rel_dir),
        ));
    };
    let canonical_bundle_dir =
        std::fs::canonicalize(&bundle_dir).map_err(|source| DefaultMountError::Io {
            path: bundle_dir.clone(),
            source,
        })?;

    let manifest_raw = read_confined_file(&bundle_dir, &canonical_bundle_dir, "plugin.json")?;
    let manifest: DesignCraftPluginManifest = serde_json::from_str(&manifest_raw)
        .map_err(|e| DefaultMountError::InvalidManifest(e.to_string()))?;
    let core_assets = validate_manifest_contract(&bundle_dir, &canonical_bundle_dir, &manifest)?;

    let Some(skills_root) =
        verify_confined_dir_no_symlink(&bundle_dir, &canonical_bundle_dir, "skills")?
    else {
        return Err(DefaultMountError::MissingAsset("skills/".to_string()));
    };
    let mut bundle_skill_files = Vec::new();
    collect_skill_files(&skills_root, &canonical_bundle_dir, &mut bundle_skill_files)?;
    if bundle_skill_files.is_empty() {
        return Err(DefaultMountError::MissingAsset(
            "skills/**/SKILL.md".to_string(),
        ));
    }

    let skill_entries: Vec<(String, PathBuf)> = bundle_skill_files
        .into_iter()
        .map(|file_path| {
            let rel = file_path
                .strip_prefix(&bundle_dir)
                .unwrap_or(&file_path)
                .to_string_lossy()
                .replace('\\', "/");
            (rel, file_path)
        })
        .collect();

    let mut registry = SkillRegistry::new();
    let mut skills = Vec::with_capacity(skill_entries.len());
    let mut bundle_hasher = Sha256::new();
    bundle_hasher.update(b"plugin.json\0");
    bundle_hasher.update(sha256_hex(manifest_raw.as_bytes()).as_bytes());
    bundle_hasher.update(b"\n");

    for asset_rel in &core_assets {
        let asset_raw = read_confined_file(&bundle_dir, &canonical_bundle_dir, asset_rel)?;
        bundle_hasher.update(asset_rel.as_bytes());
        bundle_hasher.update(b"\0");
        bundle_hasher.update(sha256_hex(asset_raw.as_bytes()).as_bytes());
        bundle_hasher.update(b"\n");
    }

    mount_skill_entries(
        skill_entries,
        &mut registry,
        &mut skills,
        &mut bundle_hasher,
    )?;

    for (stage, stage_skills) in &manifest.readiness_skill_map {
        for skill_name in stage_skills {
            let resolved = manifest
                .legacy_aliases
                .get(skill_name)
                .map(String::as_str)
                .unwrap_or(skill_name.as_str());
            if registry.skill_md_sha256(skill_name).is_none()
                && registry.skill_md_sha256(resolved).is_none()
            {
                return Err(DefaultMountError::MissingAsset(format!(
                    "readinessSkillMap '{stage}' references unmounted skill '{skill_name}'"
                )));
            }
        }
    }

    Ok(DesignCraftDefaultMount {
        bundle_dir,
        manifest,
        skills,
        registry,
        bundle_fingerprint_sha256: format!("{:x}", bundle_hasher.finalize()),
        default_enabled: true,
    })
}
