// @story 16.2
// @implements AC-04, AC-05 (Real Isolated Multi-Account BYOS Profile Management & OAuth URL Allowlist)
use std::fs;
use std::path::{Path, PathBuf};

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

use crate::BotFleetError;

pub const COWOK_DESIGN_DIR: &str = ".cowok-design";
pub const BYOS_PROFILES_DIR: &str = "byos-profiles";

const ALLOWED_OAUTH_HOST_SUFFIXES: &[&str] = &[
    "claude.ai",
    "anthropic.com",
    "openai.com",
    "chatgpt.com",
    "google.com",
    "accounts.google.com",
    "github.com",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ProfileIsolationMode {
    #[default]
    IsolatedHome,
    NativeCliSwitch,
    SharedOsKeychain,
    LocalDaemon,
}

impl ProfileIsolationMode {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::IsolatedHome => "ISOLATED_HOME",
            Self::NativeCliSwitch => "NATIVE_CLI_SWITCH",
            Self::SharedOsKeychain => "SHARED_OS_KEYCHAIN",
            Self::LocalDaemon => "LOCAL_DAEMON",
        }
    }

    pub fn from_db_str(raw: &str) -> Self {
        match raw.trim().to_ascii_uppercase().as_str() {
            "NATIVE_CLI_SWITCH" => Self::NativeCliSwitch,
            "SHARED_OS_KEYCHAIN" => Self::SharedOsKeychain,
            "LOCAL_DAEMON" => Self::LocalDaemon,
            _ => Self::IsolatedHome,
        }
    }
}

/// Normalizes flagship BYOS CLI provider IDs (`copilot` -> `github-copilot`, etc.).
pub fn canonical_byos_flagship_provider_id(raw: &str) -> String {
    let norm = raw.trim().to_ascii_lowercase();
    match norm.as_str() {
        "agy" | "antigravity" | "google-antigravity" => "agy".to_string(),
        "claude" | "claude-code" => "claude".to_string(),
        "codex" | "openai-codex" => "codex".to_string(),
        "copilot" | "github-copilot" | "gh-copilot" => "github-copilot".to_string(),
        "opencode" | "opencode-ai" => "opencode".to_string(),
        "ollama" => "ollama".to_string(),
        other => other.to_string(),
    }
}

/// Profile-aware compliance isolation mechanism for each flagship BYOS provider.
/// Reserves `IsolatedHome` for non-`default` `agy` profiles where `HOME` is actually overridden,
/// while reporting `SharedOsKeychain` for `agy`'s `default` profile.
pub fn isolation_mode_for_provider_profile(
    provider_id: &str,
    profile_key: &str,
) -> ProfileIsolationMode {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key).unwrap_or_else(|_| "default".to_string());
    match canon.as_str() {
        "github-copilot" => ProfileIsolationMode::NativeCliSwitch,
        "ollama" => ProfileIsolationMode::LocalDaemon,
        "agy" if safe_key == "default" => ProfileIsolationMode::SharedOsKeychain,
        _ => ProfileIsolationMode::IsolatedHome,
    }
}

/// Default compliance isolation mechanism for each flagship BYOS provider's `default` profile.
pub fn default_isolation_mode_for_provider(provider_id: &str) -> ProfileIsolationMode {
    isolation_mode_for_provider_profile(provider_id, "default")
}

fn profile_key_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z0-9][a-z0-9_-]{0,31}$").expect("valid profile key regex"))
}

/// Validates a BYOS profile key (`default` or `^[a-z0-9][a-z0-9_-]{0,31}$`, zero traversal).
pub fn validate_profile_key(raw: &str) -> Result<String, BotFleetError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok("default".to_string());
    }
    if trimmed == "." || trimmed == ".." || !profile_key_regex().is_match(trimmed) {
        return Err(BotFleetError::InvalidSessionSegment(format!(
            "Invalid BYOS profile key '{trimmed}': expected lowercase alphanumeric, '-' or '_' (1..=32 chars)"
        )));
    }
    Ok(trimmed.to_string())
}

/// Converts a human account label (e.g. "Work Claude Pro!") into a safe `profile_key` slug.
pub fn slugify_account_label_to_profile_key(label: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = true;
    for ch in label.trim().chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            slug.push(lower);
            prev_dash = false;
        } else if (lower == '-' || lower == '_' || lower.is_ascii_whitespace()) && !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
        if slug.len() >= 32 {
            break;
        }
    }
    while slug.ends_with('-') || slug.ends_with('_') {
        slug.pop();
    }
    if slug.is_empty() {
        "profile".to_string()
    } else {
        slug
    }
}

/// Derives a collision-resistant, filesystem-safe tenant directory segment (`<prefix>-<sha256_12>`)
/// so distinct tenants NEVER share isolated BYOS CLI profile directories.
pub fn tenant_profile_slug(tenant_id: &str) -> String {
    let trimmed = tenant_id.trim();
    let mut hasher = Sha256::new();
    hasher.update(trimmed.as_bytes());
    let digest = hasher.finalize();
    let hex_short: String = digest.iter().take(6).map(|b| format!("{b:02x}")).collect();

    let mut prefix = String::new();
    let mut prev_dash = true;
    for ch in trimmed.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            prefix.push(lower);
            prev_dash = false;
        } else if (lower == '-' || lower == '_' || lower.is_ascii_whitespace()) && !prev_dash {
            prefix.push('-');
            prev_dash = true;
        }
        if prefix.len() >= 12 {
            break;
        }
    }
    while prefix.ends_with('-') || prefix.ends_with('_') {
        prefix.pop();
    }
    if prefix.is_empty() {
        format!("t-{hex_short}")
    } else {
        format!("{prefix}-{hex_short}")
    }
}

/// Resolves the isolated profile directory `~/.cowok-design/byos-profiles/<provider>/<profile_key>`
/// when non-default profile isolation applies (`claude`, `codex`, `agy`).
/// Retained for single-tenant / legacy callers; multi-tenant code MUST use
/// `resolve_provider_profile_dir_for_tenant`.
pub fn resolve_provider_profile_dir(
    home_dir: &Path,
    provider_id: &str,
    profile_key: &str,
) -> Result<Option<PathBuf>, BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return Ok(None);
    }
    Ok(Some(
        home_dir
            .join(COWOK_DESIGN_DIR)
            .join(BYOS_PROFILES_DIR)
            .join(&canon)
            .join(&safe_key),
    ))
}

/// Resolves the tenant-isolated profile directory
/// `~/.cowok-design/byos-profiles/<tenant_slug>/<provider>/<profile_key>`
/// so Tenant A and Tenant B never share CLI credential directories.
pub fn resolve_provider_profile_dir_for_tenant(
    home_dir: &Path,
    tenant_id: &str,
    provider_id: &str,
    profile_key: &str,
) -> Result<Option<PathBuf>, BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return Ok(None);
    }
    let t_slug = tenant_profile_slug(tenant_id);
    Ok(Some(
        home_dir
            .join(COWOK_DESIGN_DIR)
            .join(BYOS_PROFILES_DIR)
            .join(&t_slug)
            .join(&canon)
            .join(&safe_key),
    ))
}

fn ensure_dir_0700_nofollow(path: &Path) -> Result<bool, BotFleetError> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(BotFleetError::SymlinkViolation(format!(
                    "Refusing symlinked BYOS profile path segment '{}'",
                    path.display()
                )));
            }
            if !meta.file_type().is_dir() {
                return Err(BotFleetError::InvalidPath(format!(
                    "Expected directory at '{}'",
                    path.display()
                )));
            }
            let empty = fs::read_dir(path)
                .map(|mut entries| entries.next().is_none())
                .unwrap_or(false);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o700));
            }
            Ok(empty)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                fs::DirBuilder::new()
                    .mode(0o700)
                    .create(path)
                    .map_err(|err| {
                        BotFleetError::Io(format!(
                            "Failed creating 0o700 BYOS profile dir '{}': {err}",
                            path.display()
                        ))
                    })?;
            }
            #[cfg(not(unix))]
            {
                fs::create_dir(path).map_err(|err| {
                    BotFleetError::Io(format!(
                        "Failed creating BYOS profile dir '{}': {err}",
                        path.display()
                    ))
                })?;
            }
            Ok(true)
        }
        Err(e) => Err(BotFleetError::Io(format!(
            "Failed inspecting BYOS profile dir '{}': {e}",
            path.display()
        ))),
    }
}

/// Safely creates `~/.cowok-design/byos-profiles/<provider>/<profile_key>` with `0o700`,
/// rejecting any symlink segment or root escape, and returns `(dir, was_brand_new_empty)`.
pub fn ensure_safe_profile_dir(
    home_dir: &Path,
    provider_id: &str,
    profile_key: &str,
) -> Result<(PathBuf, bool), BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return Err(BotFleetError::InvalidPath(format!(
            "Provider '{canon}' profile '{safe_key}' does not use an isolated profile directory"
        )));
    }
    let cowok_dir = home_dir.join(COWOK_DESIGN_DIR);
    let profiles_root = cowok_dir.join(BYOS_PROFILES_DIR);
    let provider_dir = profiles_root.join(&canon);
    let target_dir = provider_dir.join(&safe_key);

    for seg in [&cowok_dir, &profiles_root, &provider_dir] {
        let _ = ensure_dir_0700_nofollow(seg)?;
    }
    let was_brand_new_empty = ensure_dir_0700_nofollow(&target_dir)?;

    let root_real = fs::canonicalize(&profiles_root).map_err(|e| {
        BotFleetError::Io(format!(
            "Failed canonicalizing BYOS profiles root '{}': {e}",
            profiles_root.display()
        ))
    })?;
    let target_real = fs::canonicalize(&target_dir).map_err(|e| {
        BotFleetError::Io(format!(
            "Failed canonicalizing BYOS target profile '{}': {e}",
            target_dir.display()
        ))
    })?;
    if !target_real.starts_with(&root_real) {
        return Err(BotFleetError::PathTraversal(format!(
            "Resolved BYOS profile '{}' escapes '{}'",
            target_real.display(),
            root_real.display()
        )));
    }

    Ok((target_dir, was_brand_new_empty))
}

/// Safely creates `~/.cowok-design/byos-profiles/<tenant_slug>/<provider>/<profile_key>` with `0o700`,
/// rejecting any symlink segment or root escape, and returns `(dir, was_brand_new_empty)`.
pub fn ensure_safe_profile_dir_for_tenant(
    home_dir: &Path,
    tenant_id: &str,
    provider_id: &str,
    profile_key: &str,
) -> Result<(PathBuf, bool), BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return Err(BotFleetError::InvalidPath(format!(
            "Provider '{canon}' profile '{safe_key}' does not use an isolated profile directory"
        )));
    }
    ensure_profile_dir_for_tenant_internal(home_dir, tenant_id, &canon, &safe_key)
}

/// Safely creates `~/.cowok-design/byos-profiles/<tenant_slug>/<provider>/default` with `0o700`
/// and `O_NOFOLLOW`/canonicalization containment when isolating non-`"local-default"` tenants.
pub fn ensure_default_tenant_profile_dir(
    home_dir: &Path,
    tenant_id: &str,
    provider_id: &str,
) -> Result<PathBuf, BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    if !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return Err(BotFleetError::InvalidPath(format!(
            "Provider '{canon}' does not support isolated default tenant directory"
        )));
    }
    let (dir, _) = ensure_profile_dir_for_tenant_internal(home_dir, tenant_id, &canon, "default")?;
    Ok(dir)
}

fn ensure_profile_dir_for_tenant_internal(
    home_dir: &Path,
    tenant_id: &str,
    canon: &str,
    safe_key: &str,
) -> Result<(PathBuf, bool), BotFleetError> {
    let t_slug = tenant_profile_slug(tenant_id);
    let cowok_dir = home_dir.join(COWOK_DESIGN_DIR);
    let profiles_root = cowok_dir.join(BYOS_PROFILES_DIR);
    let tenant_dir = profiles_root.join(&t_slug);
    let provider_dir = tenant_dir.join(canon);
    let target_dir = provider_dir.join(safe_key);

    for seg in [&cowok_dir, &profiles_root, &tenant_dir, &provider_dir] {
        let _ = ensure_dir_0700_nofollow(seg)?;
    }
    let was_brand_new_empty = ensure_dir_0700_nofollow(&target_dir)?;

    let root_real = fs::canonicalize(&profiles_root).map_err(|e| {
        BotFleetError::Io(format!(
            "Failed canonicalizing BYOS profiles root '{}': {e}",
            profiles_root.display()
        ))
    })?;
    let target_real = fs::canonicalize(&target_dir).map_err(|e| {
        BotFleetError::Io(format!(
            "Failed canonicalizing BYOS target profile '{}': {e}",
            target_dir.display()
        ))
    })?;
    if !target_real.starts_with(&root_real) {
        return Err(BotFleetError::PathTraversal(format!(
            "Resolved BYOS profile '{}' escapes '{}'",
            target_real.display(),
            root_real.display()
        )));
    }

    Ok((target_dir, was_brand_new_empty))
}

/// Returns the environment variable override `(VAR_NAME, value)` for a profile directory.
/// When `profile_key == "default"`, returns `(VAR_NAME, "")` for `claude`/`codex` so
/// `PgidProcessSupervisor` removes the ephemeral `$COWOK_SESSION_DIR` override and uses
/// the user's real signed-in home credentials.
pub fn runtime_profile_env_override(
    home_dir: &Path,
    provider_id: &str,
    profile_key: &str,
) -> Result<Option<(&'static str, String)>, BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if let Some(dir) = resolve_provider_profile_dir(home_dir, &canon, &safe_key)? {
        let val = dir.to_string_lossy().to_string();
        return Ok(match canon.as_str() {
            "claude" => Some(("CLAUDE_CONFIG_DIR", val)),
            "codex" => Some(("CODEX_HOME", val)),
            "agy" => Some(("HOME", val)),
            _ => None,
        });
    }
    Ok(match canon.as_str() {
        // Empty string signals PgidProcessSupervisor::execute_in_session to remove the
        // ephemeral $COWOK_SESSION_DIR override so default login credentials apply.
        "claude" => Some(("CLAUDE_CONFIG_DIR", String::new())),
        "codex" => Some(("CODEX_HOME", String::new())),
        _ => None,
    })
}

/// Tenant-scoped variant of `runtime_profile_env_override` ensuring distinct tenants
/// never share isolated CLI token directories.
pub fn runtime_profile_env_override_for_tenant(
    home_dir: &Path,
    tenant_id: &str,
    provider_id: &str,
    profile_key: &str,
) -> Result<Option<(&'static str, String)>, BotFleetError> {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key)?;
    if let Some(dir) =
        resolve_provider_profile_dir_for_tenant(home_dir, tenant_id, &canon, &safe_key)?
    {
        let val = dir.to_string_lossy().to_string();
        return Ok(match canon.as_str() {
            "claude" => Some(("CLAUDE_CONFIG_DIR", val)),
            "codex" => Some(("CODEX_HOME", val)),
            "agy" => Some(("HOME", val)),
            _ => None,
        });
    }
    Ok(match canon.as_str() {
        "claude" => Some(("CLAUDE_CONFIG_DIR", String::new())),
        "codex" => Some(("CODEX_HOME", String::new())),
        _ => None,
    })
}

pub fn format_scoped_login_command(provider_id: &str, profile_key: &str) -> String {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key).unwrap_or_else(|_| "default".to_string());
    let base_cmd = match canon.as_str() {
        "claude" => "claude auth login --claudeai",
        "codex" => "codex login",
        "agy" => "agy login",
        "github-copilot" => "gh auth login --web",
        "ollama" => "ollama serve",
        _ => canon.as_str(),
    };
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return base_cmd.to_string();
    }
    let env_key = match canon.as_str() {
        "claude" => "CLAUDE_CONFIG_DIR",
        "codex" => "CODEX_HOME",
        _ => "HOME",
    };
    format!("{env_key}=~/{COWOK_DESIGN_DIR}/{BYOS_PROFILES_DIR}/{canon}/{safe_key} {base_cmd}")
}

/// Tenant-scoped variant of `format_scoped_login_command` targeting
/// `~/.cowok-design/byos-profiles/<tenant_slug>/<provider>/<profile_key>`.
pub fn format_scoped_login_command_for_tenant(
    tenant_id: &str,
    provider_id: &str,
    profile_key: &str,
) -> String {
    let canon = canonical_byos_flagship_provider_id(provider_id);
    let safe_key = validate_profile_key(profile_key).unwrap_or_else(|_| "default".to_string());
    let base_cmd = match canon.as_str() {
        "claude" => "claude auth login --claudeai",
        "codex" => "codex login",
        "agy" => "agy login",
        "github-copilot" => "gh auth login --web",
        "ollama" => "ollama serve",
        _ => canon.as_str(),
    };
    if safe_key == "default" || !matches!(canon.as_str(), "claude" | "codex" | "agy") {
        return base_cmd.to_string();
    }
    let t_slug = tenant_profile_slug(tenant_id);
    let env_key = match canon.as_str() {
        "claude" => "CLAUDE_CONFIG_DIR",
        "codex" => "CODEX_HOME",
        _ => "HOME",
    };
    format!(
        "{env_key}=~/{COWOK_DESIGN_DIR}/{BYOS_PROFILES_DIR}/{t_slug}/{canon}/{safe_key} {base_cmd}"
    )
}

/// Extracts the first `https://` OAuth URL whose host is strictly allowlisted.
pub fn extract_safe_oauth_url(raw_output: &str) -> Option<String> {
    static URL_RE: OnceLock<Regex> = OnceLock::new();
    let re = URL_RE.get_or_init(|| Regex::new(r#"https://[^\s"'<>]+"#).expect("valid url regex"));
    for m in re.find_iter(raw_output) {
        let cleaned = m.as_str().trim_end_matches(&[')', '.', ',', ';'][..]);
        let Ok(parsed) = reqwest::Url::parse(cleaned) else {
            continue;
        };
        if parsed.scheme() != "https"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            continue;
        }
        let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else {
            continue;
        };
        let allowed = ALLOWED_OAUTH_HOST_SUFFIXES
            .iter()
            .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")));
        if allowed {
            return Some(parsed.to_string());
        }
    }
    None
}

/// Verifies an official CLI installer script URL against the pinned HTTPS allowlist.
pub fn is_allowed_official_installer_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    matches!(
        host.as_str(),
        "antigravity.google" | "claude.ai" | "chatgpt.com" | "ollama.com" | "opencode.ai"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn validates_profile_keys_and_rejects_traversal() {
        assert_eq!(validate_profile_key("").unwrap(), "default");
        assert_eq!(validate_profile_key("work-pro_1").unwrap(), "work-pro_1");
        assert!(validate_profile_key("../escape").is_err());
        assert!(validate_profile_key("Work Space").is_err());
        assert!(validate_profile_key("a/b").is_err());
        assert_eq!(
            slugify_account_label_to_profile_key("Work Claude (Pro)"),
            "work-claude-pro"
        );
    }

    #[test]
    fn creates_isolated_0700_dirs_and_rejects_symlinks() {
        let dir = tempdir().expect("tempdir");
        let (created, was_new) =
            ensure_safe_profile_dir(dir.path(), "claude", "work").expect("create safe dir");
        assert!(was_new);
        assert!(created.is_dir());
        assert_eq!(
            runtime_profile_env_override(dir.path(), "claude", "work").unwrap(),
            Some(("CLAUDE_CONFIG_DIR", created.to_string_lossy().to_string()))
        );
        assert_eq!(
            runtime_profile_env_override(dir.path(), "claude", "default").unwrap(),
            Some(("CLAUDE_CONFIG_DIR", String::new()))
        );
        assert_eq!(
            default_isolation_mode_for_provider("agy"),
            ProfileIsolationMode::SharedOsKeychain
        );
        assert_eq!(
            isolation_mode_for_provider_profile("agy", "work"),
            ProfileIsolationMode::IsolatedHome
        );
        assert_eq!(
            format_scoped_login_command("agy", "work"),
            "HOME=~/.cowok-design/byos-profiles/agy/work agy login"
        );
        assert_eq!(
            runtime_profile_env_override(dir.path(), "agy", "work").unwrap(),
            Some((
                "HOME",
                dir.path()
                    .join(COWOK_DESIGN_DIR)
                    .join(BYOS_PROFILES_DIR)
                    .join("agy")
                    .join("work")
                    .to_string_lossy()
                    .to_string()
            ))
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::symlink_metadata(&created)
                .expect("meta")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o700);

            let outside = dir.path().join("outside");
            fs::create_dir_all(&outside).unwrap();
            let sym_profile = dir
                .path()
                .join(COWOK_DESIGN_DIR)
                .join(BYOS_PROFILES_DIR)
                .join("codex");
            fs::create_dir_all(sym_profile.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(&outside, &sym_profile).unwrap();
            assert!(matches!(
                ensure_safe_profile_dir(dir.path(), "codex", "work"),
                Err(BotFleetError::SymlinkViolation(_))
            ));
        }
    }

    #[test]
    fn oauth_and_installer_allowlists_block_untrusted_hosts() {
        assert_eq!(
            extract_safe_oauth_url(
                "Ignore https://evil.example.com/phish and visit https://claude.ai/oauth/authorize?code=123."
            ),
            Some("https://claude.ai/oauth/authorize?code=123".to_string())
        );
        assert_eq!(extract_safe_oauth_url("http://claude.ai/insecure"), None);
        assert_eq!(
            extract_safe_oauth_url("https://claude.ai.evil.com/phish"),
            None
        );
        assert!(is_allowed_official_installer_url(
            "https://claude.ai/install.sh"
        ));
        assert!(is_allowed_official_installer_url(
            "https://antigravity.google/cli/install.sh"
        ));
        assert!(!is_allowed_official_installer_url(
            "https://evil.sh/install.sh"
        ));
    }

    #[test]
    fn isolates_profile_dirs_strictly_per_tenant() {
        let dir = tempdir().expect("tempdir");
        let (dir_a, new_a) =
            ensure_safe_profile_dir_for_tenant(dir.path(), "tenant-a", "claude", "work")
                .expect("tenant-a dir");
        let (dir_b, new_b) =
            ensure_safe_profile_dir_for_tenant(dir.path(), "tenant-b", "claude", "work")
                .expect("tenant-b dir");
        assert!(new_a && new_b);
        assert_ne!(dir_a, dir_b);
        assert!(dir_a.is_dir() && dir_b.is_dir());

        // Distinguishes similarly-named tenants via SHA-256 suffix
        assert_ne!(
            tenant_profile_slug("tenant-a"),
            tenant_profile_slug("tenant_a")
        );

        let env_a = runtime_profile_env_override_for_tenant(dir.path(), "tenant-a", "agy", "work")
            .unwrap()
            .unwrap();
        let env_b = runtime_profile_env_override_for_tenant(dir.path(), "tenant-b", "agy", "work")
            .unwrap()
            .unwrap();
        assert_eq!(env_a.0, "HOME");
        assert_eq!(env_b.0, "HOME");
        assert_ne!(env_a.1, env_b.1);
        assert_ne!(
            format_scoped_login_command_for_tenant("tenant-a", "agy", "work"),
            format_scoped_login_command_for_tenant("tenant-b", "agy", "work")
        );
    }
}
