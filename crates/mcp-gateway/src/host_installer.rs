// @story 11.2
// @implements AC-03, AC-04 (1-Click Safe External Host MCP Config Installer with O_NOFOLLOW, File Lock, Sibling-Preserving JSON/TOML Merge, SHA-256 Backup & 1-Click Rollback)
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::ops::Range;
use std::path::{Component, Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

pub const COWOK_SERVER_KEY: &str = "cowok-design";
pub const COWOK_TOML_KEY: &str = "cowok_design";

#[derive(Debug, Error)]
pub enum HostInstallError {
    #[error("Unsupported external host client '{host_id}'.")]
    UnsupportedHost { host_id: String },
    #[error("Refused symlink path component at '{path}' (O_NOFOLLOW security policy).")]
    SymlinkRejected { path: String },
    #[error("Invalid or malformed host configuration file at '{path}': {reason}")]
    MalformedConfig { path: String, reason: String },
    #[error("Backup checksum verification failed for '{backup_path}': expected {expected}, got {actual}")]
    ChecksumMismatch {
        backup_path: String,
        expected: String,
        actual: String,
    },
    #[error("Backup file not found at '{path}'.")]
    BackupNotFound { path: String },
    #[error("No executable 'cowok-design' CLI binary found. Install the desktop app or CLI, or set COWOK_CLI_BIN.")]
    CliBinaryNotFound,
    #[error("I/O error during host config operation: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HostClientId {
    CowokAi,
    Antigravity,
    ClaudeCode,
    ClaudeDesktop,
    Codex,
    Cursor,
    Windsurf,
    Opencode,
    VsCode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HostConfigFormat {
    Json,
    Toml,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostTargetInfo {
    pub host_id: String,
    pub display_name: String,
    pub config_format: HostConfigFormat,
    pub default_relative_path: String,
    pub detected: bool,
}

impl HostClientId {
    pub const ALL: &'static [HostClientId] = &[
        Self::CowokAi,
        Self::Antigravity,
        Self::ClaudeCode,
        Self::ClaudeDesktop,
        Self::Codex,
        Self::Cursor,
        Self::Windsurf,
        Self::Opencode,
        Self::VsCode,
    ];

    pub fn parse(raw: &str) -> Result<Self, HostInstallError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "cowok_ai" | "cowok-ai" | "cowok" => Ok(Self::CowokAi),
            "antigravity" => Ok(Self::Antigravity),
            "claude_code" | "claude-code" | "claude" => Ok(Self::ClaudeCode),
            "claude_desktop" | "claude-desktop" | "claudedesktop" => Ok(Self::ClaudeDesktop),
            "codex" => Ok(Self::Codex),
            "cursor" | "grok_build" | "grok-build" | "grokbuild" => Ok(Self::Cursor),
            "windsurf" | "codeium" => Ok(Self::Windsurf),
            "opencode" | "open_code" | "open-code" => Ok(Self::Opencode),
            "vscode" | "vs-code" | "vs_code" => Ok(Self::VsCode),
            _ => Err(HostInstallError::UnsupportedHost {
                host_id: raw.to_string(),
            }),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::CowokAi => "cowok_ai",
            Self::Antigravity => "antigravity",
            Self::ClaudeCode => "claude_code",
            Self::ClaudeDesktop => "claude_desktop",
            Self::Codex => "codex",
            Self::Cursor => "cursor",
            Self::Windsurf => "windsurf",
            Self::Opencode => "opencode",
            Self::VsCode => "vscode",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            Self::CowokAi => "Cowok.ai",
            Self::Antigravity => "Antigravity",
            Self::ClaudeCode => "Claude Code",
            Self::ClaudeDesktop => "Claude Desktop",
            Self::Codex => "Codex",
            Self::Cursor => "Grok Build",
            Self::Windsurf => "Windsurf",
            Self::Opencode => "OpenCode",
            Self::VsCode => "VS Code",
        }
    }

    pub fn config_format(&self) -> HostConfigFormat {
        match self {
            Self::Codex => HostConfigFormat::Toml,
            _ => HostConfigFormat::Json,
        }
    }

    pub fn default_relative_path(&self) -> &'static str {
        match self {
            Self::CowokAi => ".cowok-ai/mcp.json",
            Self::Antigravity => ".gemini/antigravity/mcp_config.json",
            Self::ClaudeCode => ".claude.json",
            Self::ClaudeDesktop => {
                #[cfg(target_os = "macos")]
                {
                    "Library/Application Support/Claude/claude_desktop_config.json"
                }
                #[cfg(target_os = "windows")]
                {
                    "AppData/Roaming/Claude/claude_desktop_config.json"
                }
                #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
                {
                    ".config/Claude/claude_desktop_config.json"
                }
            }
            Self::Codex => ".codex/config.toml",
            Self::Cursor => ".cursor/mcp.json",
            Self::Windsurf => ".codeium/windsurf/mcp_config.json",
            Self::Opencode => ".config/opencode/opencode.json",
            Self::VsCode => ".vscode/mcp.json",
        }
    }

    pub fn json_servers_container_key(&self) -> &'static str {
        match self {
            Self::Opencode => "mcp",
            Self::VsCode => "servers",
            _ => "mcpServers",
        }
    }
}

pub fn list_supported_hosts(home_dir: Option<&Path>) -> Vec<HostTargetInfo> {
    HostClientId::ALL
        .iter()
        .map(|host| {
            let detected = home_dir
                .map(|home| {
                    let candidate = home.join(host.default_relative_path());
                    candidate
                        .parent()
                        .map(|p| {
                            fs::symlink_metadata(p)
                                .map(|m| !m.file_type().is_symlink())
                                .unwrap_or(false)
                        })
                        .unwrap_or(false)
                })
                .unwrap_or(false);
            HostTargetInfo {
                host_id: host.as_str().to_string(),
                display_name: host.display_name().to_string(),
                config_format: host.config_format(),
                default_relative_path: format!("~/{}", host.default_relative_path()),
                detected,
            }
        })
        .collect()
}

#[derive(Debug, Clone)]
pub struct HostInstallOptions {
    pub host: HostClientId,
    pub config_path: PathBuf,
    pub backup_dir: PathBuf,
    pub server_command: String,
    pub server_args: Vec<String>,
    pub server_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInstallReceipt {
    pub backup_id: String,
    pub host_id: String,
    pub display_name: String,
    pub config_path: String,
    pub backup_path: String,
    pub before_sha256: String,
    pub after_sha256: String,
    pub created_new: bool,
    pub installed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostRollbackReceipt {
    pub host_id: String,
    pub config_path: String,
    pub backup_path: String,
    pub restored_sha256: String,
    pub rolled_back_at: i64,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn is_os_root_symlink(path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        path == Path::new("/var") || path == Path::new("/tmp") || path == Path::new("/etc")
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        false
    }
}

/// Rejects any symlink at `target` or in its non-OS ancestor chain (O_NOFOLLOW defense).
pub fn reject_symlinks_in_path(target: &Path) -> Result<(), HostInstallError> {
    let mut current = PathBuf::new();
    for comp in target.components() {
        match comp {
            Component::RootDir => current.push(Path::new("/")),
            Component::Prefix(p) => current.push(p.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                return Err(HostInstallError::SymlinkRejected {
                    path: target.display().to_string(),
                });
            }
            Component::Normal(seg) => {
                current.push(seg);
                if is_os_root_symlink(&current) {
                    continue;
                }
                if let Ok(meta) = fs::symlink_metadata(&current) {
                    if meta.file_type().is_symlink() {
                        return Err(HostInstallError::SymlinkRejected {
                            path: current.display().to_string(),
                        });
                    }
                }
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn open_read_nofollow_unix(path: &Path) -> Result<Option<File>, HostInstallError> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;

    if !path.is_absolute() {
        return Err(HostInstallError::MalformedConfig {
            path: path.display().to_string(),
            reason: "Host config path must be absolute".to_string(),
        });
    }

    let mut segments: Vec<std::ffi::OsString> = Vec::new();
    let mut prefix_checked = PathBuf::from("/");
    for comp in path.components() {
        match comp {
            Component::RootDir => {}
            Component::CurDir => {}
            Component::ParentDir | Component::Prefix(_) => {
                return Err(HostInstallError::SymlinkRejected {
                    path: path.display().to_string(),
                });
            }
            Component::Normal(seg) => {
                let candidate = prefix_checked.join(seg);
                if segments.is_empty() && is_os_root_symlink(&candidate) {
                    if let Ok(resolved) = fs::canonicalize(&candidate) {
                        for rcomp in resolved.components() {
                            if let Component::Normal(rseg) = rcomp {
                                segments.push(rseg.to_os_string());
                            }
                        }
                        prefix_checked = resolved;
                        continue;
                    }
                }
                segments.push(seg.to_os_string());
                prefix_checked.push(seg);
            }
        }
    }

    let Some((file_name, dir_segments)) = segments.split_last() else {
        return Err(HostInstallError::MalformedConfig {
            path: path.display().to_string(),
            reason: "Host config path is not a regular file".to_string(),
        });
    };

    let root_c = CString::new("/").map_err(|_| HostInstallError::MalformedConfig {
        path: path.display().to_string(),
        reason: "Invalid NUL byte in path".to_string(),
    })?;
    // SAFETY: `root_c` is a valid NUL-terminated CString pointing to "/"; flags are read-only constants.
    let root_raw = unsafe {
        libc::open(
            root_c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
        )
    };
    if root_raw < 0 {
        return Err(HostInstallError::Io(std::io::Error::last_os_error()));
    }
    // SAFETY: `root_raw` is a newly opened, valid file descriptor checked `>= 0` and not owned elsewhere.
    let mut cur_fd = unsafe { OwnedFd::from_raw_fd(root_raw) };

    for seg in dir_segments {
        let seg_c =
            CString::new(seg.as_bytes()).map_err(|_| HostInstallError::MalformedConfig {
                path: path.display().to_string(),
                reason: "Invalid NUL byte in path component".to_string(),
            })?;
        // SAFETY: `cur_fd` is a live directory fd owned by this function and `seg_c` is a valid NUL-terminated CString.
        let next_raw = unsafe {
            libc::openat(
                cur_fd.as_raw_fd(),
                seg_c.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if next_raw < 0 {
            let err = std::io::Error::last_os_error();
            return match err.raw_os_error() {
                Some(libc::ENOENT) => Ok(None),
                Some(libc::ELOOP) => Err(HostInstallError::SymlinkRejected {
                    path: path.display().to_string(),
                }),
                Some(libc::ENOTDIR) => Err(HostInstallError::MalformedConfig {
                    path: path.display().to_string(),
                    reason: "Host config ancestor is not a directory".to_string(),
                }),
                _ => Err(HostInstallError::Io(err)),
            };
        }
        // SAFETY: `next_raw` is a newly opened, valid directory fd checked `>= 0` and uniquely owned by `cur_fd`.
        cur_fd = unsafe { OwnedFd::from_raw_fd(next_raw) };
    }

    let file_c =
        CString::new(file_name.as_bytes()).map_err(|_| HostInstallError::MalformedConfig {
            path: path.display().to_string(),
            reason: "Invalid NUL byte in file name".to_string(),
        })?;
    // SAFETY: `cur_fd` is a live directory fd and `file_c` is a valid NUL-terminated CString; flags prevent symlink follow and FIFO blocking.
    let file_raw = unsafe {
        libc::openat(
            cur_fd.as_raw_fd(),
            file_c.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if file_raw < 0 {
        let err = std::io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ENOENT) => Ok(None),
            Some(libc::ELOOP) => Err(HostInstallError::SymlinkRejected {
                path: path.display().to_string(),
            }),
            _ => Err(HostInstallError::Io(err)),
        };
    }
    // SAFETY: `file_raw` is a newly opened, valid file descriptor checked `>= 0` and not owned elsewhere.
    let file = unsafe { File::from_raw_fd(file_raw) };
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(HostInstallError::MalformedConfig {
            path: path.display().to_string(),
            reason: "Host config path is not a regular file".to_string(),
        });
    }
    Ok(Some(file))
}

fn open_read_nofollow(path: &Path) -> Result<Option<File>, HostInstallError> {
    #[cfg(unix)]
    {
        open_read_nofollow_unix(path)
    }
    #[cfg(not(unix))]
    {
        reject_symlinks_in_path(path)?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        match opts.open(path) {
            Ok(file) => {
                let meta = file.metadata()?;
                if !meta.is_file() {
                    return Err(HostInstallError::MalformedConfig {
                        path: path.display().to_string(),
                        reason: "Host config path is not a regular file".to_string(),
                    });
                }
                Ok(Some(file))
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(HostInstallError::Io(err)),
        }
    }
}

fn write_atomic_nofollow(target: &Path, content: &[u8]) -> Result<(), HostInstallError> {
    reject_symlinks_in_path(target)?;
    let parent = target.parent().ok_or_else(|| {
        HostInstallError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Target config path has no parent directory",
        ))
    })?;
    fs::create_dir_all(parent)?;
    reject_symlinks_in_path(parent)?;

    let tmp_name = format!(
        ".{}.tmp-{}",
        target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("mcp-config"),
        Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut tmp_file = opts.open(&tmp_path)?;
    tmp_file.write_all(content)?;
    tmp_file.sync_all()?;
    drop(tmp_file);

    // Re-verify target right before atomic rename
    if let Ok(meta) = fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() {
            let _ = fs::remove_file(&tmp_path);
            return Err(HostInstallError::SymlinkRejected {
                path: target.display().to_string(),
            });
        }
    }
    fs::rename(&tmp_path, target)?;
    Ok(())
}

struct AdvisoryFileLock {
    _file: File,
}

impl AdvisoryFileLock {
    fn acquire(lock_path: &Path) -> Result<Self, HostInstallError> {
        if let Some(parent) = lock_path.parent() {
            fs::create_dir_all(parent)?;
            reject_symlinks_in_path(parent)?;
        }
        reject_symlinks_in_path(lock_path)?;
        let mut opts = OpenOptions::new();
        opts.read(true).write(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let file = opts.open(lock_path)?;
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            // SAFETY: file descriptor is valid and owned by `file` for the lifetime of this guard.
            let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) };
            if rc != 0 {
                return Err(HostInstallError::Io(std::io::Error::last_os_error()));
            }
        }
        Ok(Self { _file: file })
    }
}

fn build_json_host_entry(
    host: HostClientId,
    server_command: &str,
    server_args: &[String],
) -> serde_json::Value {
    match host {
        HostClientId::Antigravity => serde_json::json!({
            "command": server_command,
            "args": server_args,
            "disabled": false
        }),
        HostClientId::Opencode => {
            let mut full_cmd = Vec::with_capacity(1 + server_args.len());
            full_cmd.push(server_command.to_string());
            full_cmd.extend(server_args.iter().cloned());
            serde_json::json!({
                "type": "local",
                "command": full_cmd,
                "enabled": true
            })
        }
        HostClientId::VsCode => serde_json::json!({
            "type": "stdio",
            "command": server_command,
            "args": server_args
        }),
        HostClientId::ClaudeDesktop
        | HostClientId::Windsurf
        | HostClientId::Cursor
        | HostClientId::ClaudeCode
        | HostClientId::CowokAi
        | HostClientId::Codex => serde_json::json!({
            "command": server_command,
            "args": server_args
        }),
    }
}

/// Merges the `cowok-design` stanza into a JSON host config while preserving every sibling key and server.
pub fn merge_json_host_config(
    existing_raw: &str,
    host: HostClientId,
    server_command: &str,
    server_args: &[String],
    server_url: &str,
    path_for_err: &str,
) -> Result<String, HostInstallError> {
    let mut root: serde_json::Value = if existing_raw.trim().is_empty() {
        serde_json::json!({})
    } else {
        serde_json::from_str(existing_raw).map_err(|e| HostInstallError::MalformedConfig {
            path: path_for_err.to_string(),
            reason: e.to_string(),
        })?
    };

    let root_obj = root
        .as_object_mut()
        .ok_or_else(|| HostInstallError::MalformedConfig {
            path: path_for_err.to_string(),
            reason: "Root JSON configuration must be an object".to_string(),
        })?;

    let container_key = host.json_servers_container_key();
    if !root_obj.contains_key(container_key) {
        root_obj.insert(container_key.to_string(), serde_json::json!({}));
    }
    let servers_obj = root_obj
        .get_mut(container_key)
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(|| HostInstallError::MalformedConfig {
            path: path_for_err.to_string(),
            reason: format!("'{container_key}' must be a JSON object"),
        })?;

    let entry = build_json_host_entry(host, server_command, server_args);
    let _ = server_url;
    servers_obj.insert(COWOK_SERVER_KEY.to_string(), entry);

    serde_json::to_string_pretty(&root)
        .map(|s| format!("{s}\n"))
        .map_err(|e| HostInstallError::MalformedConfig {
            path: path_for_err.to_string(),
            reason: e.to_string(),
        })
}

fn escape_toml_string(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 8);
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 || (c as u32) == 0x7F => {
                out.push_str(&format!("\\u{:04X}", c as u32));
            }
            c => out.push(c),
        }
    }
    out
}

#[derive(Debug, Clone)]
enum ParsedTomlValue {
    Str(String),
    Bool(bool),
    StrArray(Vec<String>),
    InlineTable,
    Other,
}

fn is_exact_cowok_toml_section(segments: &[String]) -> bool {
    segments.len() == 2 && segments[0] == "mcp_servers" && segments[1] == COWOK_TOML_KEY
}

fn is_cowok_toml_section(segments: &[String]) -> bool {
    segments.len() >= 2 && segments[0] == "mcp_servers" && segments[1] == COWOK_TOML_KEY
}

const MAX_TOML_DEPTH: usize = 32;
const MAX_HOST_CONFIG_BYTES: usize = 1_048_576;

struct TomlStructuralParser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
}

impl<'a> TomlStructuralParser<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            bytes: src.as_bytes(),
            pos: 0,
            depth: 0,
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn starts_with(&self, needle: &str) -> bool {
        self.bytes[self.pos..].starts_with(needle.as_bytes())
    }

    fn skip_inline_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t')) {
            self.pos += 1;
        }
    }

    fn skip_comment_to_eol(&mut self) {
        if self.peek() == Some(b'#') {
            while let Some(b) = self.peek() {
                if b == b'\n' || b == b'\r' {
                    break;
                }
                self.pos += 1;
            }
        }
    }

    fn skip_ws_comments_newlines(&mut self) {
        loop {
            while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
                self.pos += 1;
            }
            if self.peek() == Some(b'#') {
                self.skip_comment_to_eol();
            } else {
                break;
            }
        }
    }

    fn expect_line_end(&mut self) -> Result<(), String> {
        self.skip_inline_ws();
        self.skip_comment_to_eol();
        match self.peek() {
            None => Ok(()),
            Some(b'\n') => {
                self.pos += 1;
                Ok(())
            }
            Some(b'\r') => {
                self.pos += 1;
                if self.peek() == Some(b'\n') {
                    self.pos += 1;
                }
                Ok(())
            }
            Some(other) => Err(format!(
                "Unexpected trailing character '{}' at byte {}",
                other as char, self.pos
            )),
        }
    }

    fn parse_basic_string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'"') {
            return Err(format!("Expected '\"' at byte {}", self.pos));
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let ch = self.src[self.pos..]
                .chars()
                .next()
                .ok_or_else(|| "Unexpected EOF in basic string".to_string())?;
            self.pos += ch.len_utf8();
            match ch {
                '"' => return Ok(out),
                '\n' | '\r' => {
                    return Err("Unterminated single-line basic string before newline".to_string());
                }
                c if (c as u32) < 0x20 && c != '\t' => {
                    return Err(format!(
                        "Unescaped control character U+{:04X} in basic string",
                        c as u32
                    ));
                }
                '\\' => {
                    let esc = self.parse_escape_sequence()?;
                    out.push(esc);
                }
                c => out.push(c),
            }
        }
        Err("Unterminated basic string".to_string())
    }

    fn parse_multiline_basic_string(&mut self) -> Result<String, String> {
        if !self.starts_with("\"\"\"") {
            return Err(format!("Expected '\"\"\"' at byte {}", self.pos));
        }
        self.pos += 3;
        if self.peek() == Some(b'\r') {
            self.pos += 1;
            if self.peek() == Some(b'\n') {
                self.pos += 1;
            }
        } else if self.peek() == Some(b'\n') {
            self.pos += 1;
        }

        let mut out = String::new();
        while self.pos < self.bytes.len() {
            if self.starts_with("\"\"\"") {
                self.pos += 3;
                // TOML allows up to 2 extra quotes at the end of a multiline basic string
                let mut extra = 0;
                while self.peek() == Some(b'"') && extra < 2 {
                    out.push('"');
                    self.pos += 1;
                    extra += 1;
                }
                return Ok(out);
            }
            let ch = self.src[self.pos..]
                .chars()
                .next()
                .ok_or_else(|| "Unexpected EOF in multiline basic string".to_string())?;
            self.pos += ch.len_utf8();
            if ch == '\\' {
                // Line-ending backslash trims whitespace and newlines
                let saved = self.pos;
                self.skip_inline_ws();
                if matches!(self.peek(), Some(b'\n' | b'\r')) {
                    while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
                        self.pos += 1;
                    }
                } else {
                    self.pos = saved;
                    let esc = self.parse_escape_sequence()?;
                    out.push(esc);
                }
            } else {
                out.push(ch);
            }
        }
        Err("Unterminated multiline basic string".to_string())
    }

    fn parse_escape_sequence(&mut self) -> Result<char, String> {
        let Some(esc) = self.peek() else {
            return Err("Unterminated escape sequence".to_string());
        };
        self.pos += 1;
        match esc {
            b'b' => Ok('\u{0008}'),
            b't' => Ok('\t'),
            b'n' => Ok('\n'),
            b'f' => Ok('\u{000C}'),
            b'r' => Ok('\r'),
            b'"' => Ok('"'),
            b'\\' => Ok('\\'),
            b'u' => self.parse_unicode_escape(4),
            b'U' => self.parse_unicode_escape(8),
            _ => Err("Invalid TOML escape sequence".to_string()),
        }
    }

    fn parse_unicode_escape(&mut self, digits: usize) -> Result<char, String> {
        let end = self.pos + digits;
        let Some(hex) = self.src.get(self.pos..end) else {
            return Err("Incomplete unicode escape in TOML string".to_string());
        };
        self.pos = end;
        let code = u32::from_str_radix(hex, 16)
            .map_err(|_| format!("Invalid hex unicode escape '{hex}'"))?;
        char::from_u32(code).ok_or_else(|| format!("Invalid unicode scalar value U+{code:X}"))
    }

    fn parse_literal_string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'\'') {
            return Err(format!("Expected '\\'' at byte {}", self.pos));
        }
        self.pos += 1;
        let start = self.pos;
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'\'' {
                let s = self.src[start..self.pos].to_string();
                self.pos += 1;
                return Ok(s);
            }
            if b == b'\n' || b == b'\r' {
                return Err("Unterminated literal string before newline".to_string());
            }
            self.pos += 1;
        }
        Err("Unterminated literal string".to_string())
    }

    fn parse_multiline_literal_string(&mut self) -> Result<String, String> {
        if !self.starts_with("'''") {
            return Err(format!("Expected \"'''\" at byte {}", self.pos));
        }
        self.pos += 3;
        if self.peek() == Some(b'\r') {
            self.pos += 1;
            if self.peek() == Some(b'\n') {
                self.pos += 1;
            }
        } else if self.peek() == Some(b'\n') {
            self.pos += 1;
        }
        let start = self.pos;
        while self.pos < self.bytes.len() {
            if self.starts_with("'''") {
                let end = self.pos;
                self.pos += 3;
                let mut extra = 0;
                while self.peek() == Some(b'\'') && extra < 2 {
                    self.pos += 1;
                    extra += 1;
                }
                let mut out = self.src[start..end].to_string();
                for _ in 0..extra {
                    out.push('\'');
                }
                return Ok(out);
            }
            self.pos += 1;
        }
        Err("Unterminated multiline literal string".to_string())
    }

    fn parse_key_segment(&mut self) -> Result<String, String> {
        self.skip_inline_ws();
        match self.peek() {
            Some(b'"') => self.parse_basic_string(),
            Some(b'\'') => self.parse_literal_string(),
            Some(_) => {
                let start = self.pos;
                while let Some(b) = self.peek() {
                    if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                        self.pos += 1;
                    } else {
                        break;
                    }
                }
                if self.pos == start {
                    return Err(format!("Expected TOML key at byte {}", self.pos));
                }
                Ok(self.src[start..self.pos].to_string())
            }
            None => Err("Unexpected EOF while parsing TOML key".to_string()),
        }
    }

    fn parse_key_path(&mut self) -> Result<Vec<String>, String> {
        let mut segments = vec![self.parse_key_segment()?];
        loop {
            self.skip_inline_ws();
            if self.peek() == Some(b'.') {
                self.pos += 1;
                segments.push(self.parse_key_segment()?);
            } else {
                break;
            }
        }
        Ok(segments)
    }

    fn parse_array(&mut self) -> Result<ParsedTomlValue, String> {
        if self.peek() != Some(b'[') {
            return Err(format!("Expected '[' at byte {}", self.pos));
        }
        self.depth += 1;
        if self.depth > MAX_TOML_DEPTH {
            return Err(format!("TOML nesting depth exceeded {MAX_TOML_DEPTH}"));
        }
        self.pos += 1;
        let res = (|| {
            let mut all_strings = true;
            let mut strings = Vec::new();
            loop {
                self.skip_ws_comments_newlines();
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(if all_strings {
                        ParsedTomlValue::StrArray(strings)
                    } else {
                        ParsedTomlValue::Other
                    });
                }
                match self.parse_value()? {
                    ParsedTomlValue::Str(s) => strings.push(s),
                    _ => all_strings = false,
                }
                self.skip_ws_comments_newlines();
                match self.peek() {
                    Some(b',') => {
                        self.pos += 1;
                    }
                    Some(b']') => {
                        self.pos += 1;
                        return Ok(if all_strings {
                            ParsedTomlValue::StrArray(strings)
                        } else {
                            ParsedTomlValue::Other
                        });
                    }
                    _ => {
                        return Err(format!(
                            "Expected ',' or ']' in TOML array at byte {}",
                            self.pos
                        ))
                    }
                }
            }
        })();
        self.depth -= 1;
        res
    }

    fn parse_inline_table(&mut self) -> Result<(), String> {
        if self.peek() != Some(b'{') {
            return Err(format!("Expected '{{' at byte {}", self.pos));
        }
        self.depth += 1;
        if self.depth > MAX_TOML_DEPTH {
            return Err(format!("TOML nesting depth exceeded {MAX_TOML_DEPTH}"));
        }
        self.pos += 1;
        let res = (|| {
            self.skip_inline_ws();
            if self.peek() == Some(b'}') {
                self.pos += 1;
                return Ok(());
            }
            let mut seen_inline_keys: HashSet<Vec<String>> = HashSet::new();
            loop {
                self.skip_inline_ws();
                let inline_key = self.parse_key_path()?;
                if !seen_inline_keys.insert(inline_key) {
                    return Err("Duplicate key in TOML inline table".to_string());
                }
                self.skip_inline_ws();
                if self.peek() != Some(b'=') {
                    return Err(format!("Expected '=' in inline table at byte {}", self.pos));
                }
                self.pos += 1;
                self.skip_inline_ws();
                self.parse_value()?;
                self.skip_inline_ws();
                match self.peek() {
                    Some(b',') => {
                        self.pos += 1;
                    }
                    Some(b'}') => {
                        self.pos += 1;
                        return Ok(());
                    }
                    _ => {
                        return Err(format!(
                            "Expected ',' or '}}' in inline table at byte {}",
                            self.pos
                        ));
                    }
                }
            }
        })();
        self.depth -= 1;
        res
    }

    fn parse_bare_scalar(&mut self) -> Result<ParsedTomlValue, String> {
        let start = self.pos;
        while let Some(b) = self.peek() {
            if matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'#' | b',' | b']' | b'}') {
                break;
            }
            self.pos += 1;
        }
        if self.pos == start {
            return Err(format!("Missing TOML value at byte {}", self.pos));
        }
        let mut token = &self.src[start..self.pos];
        // Support RFC 3339 datetime with a single space separator between date and time
        if is_iso_date_prefix(token) && self.peek() == Some(b' ') {
            let saved = self.pos;
            self.pos += 1;
            let time_start = self.pos;
            while let Some(b) = self.peek() {
                if matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'#' | b',' | b']' | b'}') {
                    break;
                }
                self.pos += 1;
            }
            let time_part = &self.src[time_start..self.pos];
            if is_iso_time_token(time_part) {
                token = &self.src[start..self.pos];
            } else {
                self.pos = saved;
            }
        }

        if token == "true" {
            Ok(ParsedTomlValue::Bool(true))
        } else if token == "false" {
            Ok(ParsedTomlValue::Bool(false))
        } else if is_valid_toml_bare_scalar(token) {
            Ok(ParsedTomlValue::Other)
        } else {
            Err("Invalid TOML scalar value".to_string())
        }
    }

    fn parse_value(&mut self) -> Result<ParsedTomlValue, String> {
        self.skip_inline_ws();
        if self.starts_with("\"\"\"") {
            self.parse_multiline_basic_string()
                .map(ParsedTomlValue::Str)
        } else if self.starts_with("'''") {
            self.parse_multiline_literal_string()
                .map(ParsedTomlValue::Str)
        } else {
            match self.peek() {
                Some(b'"') => self.parse_basic_string().map(ParsedTomlValue::Str),
                Some(b'\'') => self.parse_literal_string().map(ParsedTomlValue::Str),
                Some(b'[') => self.parse_array(),
                Some(b'{') => self
                    .parse_inline_table()
                    .map(|()| ParsedTomlValue::InlineTable),
                Some(_) => self.parse_bare_scalar(),
                None => Err("Unexpected EOF where TOML value was expected".to_string()),
            }
        }
    }

    fn parse_document_with_options(
        &mut self,
        extract_codex: bool,
    ) -> Result<(Vec<Range<usize>>, Option<CodexTomlEntry>), &'static str> {
        let mut explicit_tables: HashSet<Vec<String>> = HashSet::new();
        let mut inline_tables: HashSet<Vec<String>> = HashSet::new();
        let mut seen_keys: HashSet<Vec<String>> = HashSet::new();
        let mut aot_counts: std::collections::HashMap<Vec<String>, usize> =
            std::collections::HashMap::new();
        let mut removed_ranges: Vec<Range<usize>> = Vec::new();
        let mut active_cowok_range: Option<Range<usize>> = None;
        let mut current_table: Vec<String> = Vec::new();
        let mut current_table_scope: Vec<String> = Vec::new();

        let mut saw_cowok = false;
        let mut command: Option<String> = None;
        let mut args: Vec<String> = Vec::new();
        let mut disabled = false;

        loop {
            self.skip_ws_comments_newlines();
            if self.pos >= self.bytes.len() {
                break;
            }
            let stmt_start = self.pos;
            if self.starts_with("[[") {
                if let Some(range) = active_cowok_range.take() {
                    removed_ranges.push(range);
                }
                self.pos += 2;
                let segments = self
                    .parse_key_path()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                self.skip_inline_ws();
                if !self.starts_with("]]") {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                self.pos += 2;
                self.expect_line_end()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                if is_exact_cowok_toml_section(&segments) {
                    return Err("HOST_CONFIG_INVALID_ENTRY");
                }
                if inline_tables.contains(&segments) || seen_keys.contains(&segments) {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                let idx = aot_counts
                    .entry(segments.clone())
                    .and_modify(|c| *c += 1)
                    .or_insert(0);
                current_table = segments.clone();
                current_table_scope = segments.clone();
                current_table_scope.push(format!("#{idx}"));
                if is_cowok_toml_section(&segments) {
                    active_cowok_range = Some(stmt_start..self.pos);
                }
            } else if self.peek() == Some(b'[') {
                if let Some(range) = active_cowok_range.take() {
                    removed_ranges.push(range);
                }
                self.pos += 1;
                let segments = self
                    .parse_key_path()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                self.skip_inline_ws();
                if self.peek() != Some(b']') {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                self.pos += 1;
                self.expect_line_end()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                if !explicit_tables.insert(segments.clone())
                    || inline_tables.contains(&segments)
                    || seen_keys.contains(&segments)
                {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                for i in 1..segments.len() {
                    let prefix = &segments[..i];
                    if inline_tables.contains(prefix)
                        || (seen_keys.contains(prefix) && !explicit_tables.contains(prefix))
                    {
                        return Err("HOST_CONFIG_INVALID_TOML");
                    }
                }
                current_table = segments.clone();
                current_table_scope = segments.clone();
                if is_exact_cowok_toml_section(&segments) {
                    saw_cowok = true;
                }
                if is_cowok_toml_section(&segments) {
                    active_cowok_range = Some(stmt_start..self.pos);
                }
            } else {
                let key = self
                    .parse_key_path()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                self.skip_inline_ws();
                if self.peek() != Some(b'=') {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                self.pos += 1;
                self.skip_inline_ws();
                let val = self.parse_value().map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                self.expect_line_end()
                    .map_err(|_| "HOST_CONFIG_INVALID_TOML")?;
                if let Some(ref mut range) = active_cowok_range {
                    range.end = self.pos;
                }
                let mut full_path = current_table.clone();
                full_path.extend(key.clone());
                let mut scoped_key = current_table_scope.clone();
                scoped_key.extend(key.clone());
                if explicit_tables.contains(&full_path)
                    || inline_tables.contains(&full_path)
                    || !seen_keys.insert(scoped_key.clone())
                {
                    return Err("HOST_CONFIG_INVALID_TOML");
                }
                for i in 1..scoped_key.len() {
                    let prefix = &scoped_key[..i];
                    if inline_tables.contains(prefix) {
                        return Err("HOST_CONFIG_INVALID_TOML");
                    }
                }
                if matches!(val, ParsedTomlValue::InlineTable) {
                    inline_tables.insert(full_path.clone());
                    if is_exact_cowok_toml_section(&full_path) {
                        if extract_codex {
                            return Err("HOST_CONFIG_INVALID_ENTRY");
                        }
                        removed_ranges.push(stmt_start..self.pos);
                    }
                }
                if extract_codex
                    && full_path.len() == 3
                    && full_path[0] == "mcp_servers"
                    && full_path[1] == COWOK_TOML_KEY
                {
                    saw_cowok = true;
                    let field = &full_path[2];
                    match field.as_str() {
                        "command" => match val {
                            ParsedTomlValue::Str(s) => command = Some(s),
                            _ => return Err("HOST_CONFIG_INVALID_COMMAND_TYPE"),
                        },
                        "args" => match val {
                            ParsedTomlValue::StrArray(v) => args = v,
                            _ => return Err("HOST_CONFIG_INVALID_ARGS_TYPE"),
                        },
                        "enabled" => match val {
                            ParsedTomlValue::Bool(true) => {}
                            ParsedTomlValue::Bool(false) => disabled = true,
                            _ => return Err("HOST_CONFIG_INVALID_BOOL_FLAG"),
                        },
                        "disabled" => match val {
                            ParsedTomlValue::Bool(false) => {}
                            ParsedTomlValue::Bool(true) => disabled = true,
                            _ => return Err("HOST_CONFIG_INVALID_BOOL_FLAG"),
                        },
                        "type" => match val {
                            ParsedTomlValue::Str(s) if s == "stdio" => {}
                            _ => return Err("HOST_CONFIG_INVALID_TRANSPORT_TYPE"),
                        },
                        _ => {}
                    }
                }
            }
        }

        if let Some(range) = active_cowok_range {
            removed_ranges.push(range);
        }

        let codex_entry = if extract_codex && saw_cowok {
            Some((
                command.ok_or("HOST_CONFIG_MISSING_COMMAND")?,
                args,
                disabled,
            ))
        } else {
            None
        };
        Ok((removed_ranges, codex_entry))
    }

    fn parse_document_and_find_cowok_ranges(&mut self) -> Result<Vec<Range<usize>>, String> {
        self.parse_document_with_options(false)
            .map(|(ranges, _)| ranges)
            .map_err(|code| code.to_string())
    }

    fn parse_codex_cowok_entry(&mut self) -> Result<Option<CodexTomlEntry>, &'static str> {
        self.parse_document_with_options(true)
            .map(|(_, entry)| entry)
    }
}

fn is_iso_date_prefix(tok: &str) -> bool {
    let b = tok.as_bytes();
    b.len() == 10
        && b[0..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[7] == b'-'
        && b[8..10].iter().all(u8::is_ascii_digit)
}

fn is_iso_time_token(tok: &str) -> bool {
    let b = tok.as_bytes();
    b.len() >= 8
        && b[0..2].iter().all(u8::is_ascii_digit)
        && b[2] == b':'
        && b[3..5].iter().all(u8::is_ascii_digit)
        && b[5] == b':'
        && b[6..8].iter().all(u8::is_ascii_digit)
}

fn is_valid_toml_bare_scalar(token: &str) -> bool {
    if matches!(
        token,
        "true" | "false" | "inf" | "+inf" | "-inf" | "nan" | "+nan" | "-nan"
    ) {
        return true;
    }
    if is_iso_date_prefix(token) || is_iso_time_token(token) {
        return true;
    }
    if token.is_ascii()
        && token.len() >= 19
        && is_iso_date_prefix(&token[..10])
        && matches!(token.as_bytes()[10], b'T' | b't' | b' ')
        && is_iso_time_token(&token[11..])
    {
        return true;
    }
    let unsigned = token.strip_prefix(['+', '-']).unwrap_or(token);
    if let Some(hex) = unsigned.strip_prefix("0x") {
        return !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit() || b == b'_');
    }
    if let Some(oct) = unsigned.strip_prefix("0o") {
        return !oct.is_empty() && oct.bytes().all(|b| matches!(b, b'0'..=b'7' | b'_'));
    }
    if let Some(bin) = unsigned.strip_prefix("0b") {
        return !bin.is_empty() && bin.bytes().all(|b| matches!(b, b'0' | b'1' | b'_'));
    }
    if unsigned.is_empty() || !unsigned.as_bytes()[0].is_ascii_digit() {
        return false;
    }
    let cleaned = unsigned.replace('_', "");
    cleaned.parse::<f64>().is_ok()
}

fn validate_toml_document(
    src: &str,
    path_for_err: &str,
) -> Result<Vec<Range<usize>>, HostInstallError> {
    let mut parser = TomlStructuralParser::new(src);
    parser
        .parse_document_and_find_cowok_ranges()
        .map_err(|reason| HostInstallError::MalformedConfig {
            path: path_for_err.to_string(),
            reason,
        })
}

fn merge_codex_toml_config_with_path(
    existing_raw: &str,
    server_command: &str,
    server_args: &[String],
    server_url: &str,
    path_for_err: &str,
) -> Result<String, HostInstallError> {
    let removed_ranges = validate_toml_document(existing_raw, path_for_err)?;

    let args_formatted = server_args
        .iter()
        .map(|a| format!("\"{}\"", escape_toml_string(a)))
        .collect::<Vec<_>>()
        .join(", ");

    let _ = server_url;
    let new_block = format!(
        "[mcp_servers.{COWOK_TOML_KEY}]\ncommand = \"{}\"\nargs = [{args_formatted}]\n",
        escape_toml_string(server_command),
    );

    let mut kept = String::with_capacity(existing_raw.len());
    let mut cursor = 0usize;
    for range in removed_ranges {
        if range.start > cursor {
            kept.push_str(&existing_raw[cursor..range.start]);
        }
        cursor = range.end;
    }
    if cursor < existing_raw.len() {
        kept.push_str(&existing_raw[cursor..]);
    }

    let kept_trimmed = kept.trim_end();
    let merged = if kept_trimmed.is_empty() {
        new_block
    } else {
        format!("{kept_trimmed}\n\n{new_block}")
    };

    // Verify merged output parses cleanly as valid TOML before returning
    let _ = validate_toml_document(&merged, path_for_err)?;
    Ok(merged)
}

/// Merges `[mcp_servers.cowok_design]` into Codex TOML without clobbering sibling tables or comments.
pub fn merge_codex_toml_config(
    existing_raw: &str,
    server_command: &str,
    server_args: &[String],
    server_url: &str,
) -> Result<String, HostInstallError> {
    merge_codex_toml_config_with_path(
        existing_raw,
        server_command,
        server_args,
        server_url,
        "config.toml",
    )
}

/// Installs Cowok-Design MCP server config into the target host with `O_NOFOLLOW`, advisory lock,
/// SHA-256 pre-write backup, sibling-preserving JSON/TOML merge, and atomic rename.
pub fn install_host_config(
    opts: &HostInstallOptions,
) -> Result<HostInstallReceipt, HostInstallError> {
    let config_path_str = opts
        .config_path
        .to_str()
        .ok_or_else(|| HostInstallError::MalformedConfig {
            path: "<config>".to_string(),
            reason: "Path is not valid UTF-8".to_string(),
        })?
        .to_string();
    reject_symlinks_in_path(&opts.config_path)?;
    reject_symlinks_in_path(&opts.backup_dir)?;
    fs::create_dir_all(&opts.backup_dir)?;

    let lock_path = opts
        .backup_dir
        .join(format!(".{}.install.lock", opts.host.as_str()));
    let _lock = AdvisoryFileLock::acquire(&lock_path)?;

    let (existing_bytes, created_new) = match open_read_nofollow(&opts.config_path)? {
        Some(mut file) => {
            let mut buf = Vec::new();
            file.read_to_end(&mut buf)?;
            (buf, false)
        }
        None => (Vec::new(), true),
    };

    let before_sha256 = sha256_hex(&existing_bytes);
    let existing_str = String::from_utf8(existing_bytes.clone()).map_err(|e| {
        HostInstallError::MalformedConfig {
            path: opts.config_path.display().to_string(),
            reason: format!("Host config is not valid UTF-8: {e}"),
        }
    })?;

    let merged = match opts.host.config_format() {
        HostConfigFormat::Json => merge_json_host_config(
            &existing_str,
            opts.host,
            &opts.server_command,
            &opts.server_args,
            &opts.server_url,
            &opts.config_path.display().to_string(),
        )?,
        HostConfigFormat::Toml => merge_codex_toml_config_with_path(
            &existing_str,
            &opts.server_command,
            &opts.server_args,
            &opts.server_url,
            &opts.config_path.display().to_string(),
        )?,
    };

    let backup_id = Uuid::new_v4().to_string();
    let now_ms = Utc::now().timestamp_millis();
    let backup_file_name = format!("{}-{}-{}.bak", opts.host.as_str(), now_ms, backup_id);
    let backup_path = opts.backup_dir.join(backup_file_name);
    let backup_path_str = backup_path
        .to_str()
        .ok_or_else(|| HostInstallError::MalformedConfig {
            path: "<backup>".to_string(),
            reason: "Path is not valid UTF-8".to_string(),
        })?
        .to_string();
    write_atomic_nofollow(&backup_path, &existing_bytes)?;

    let merged_bytes = merged.as_bytes();
    let after_sha256 = sha256_hex(merged_bytes);
    write_atomic_nofollow(&opts.config_path, merged_bytes)?;

    Ok(HostInstallReceipt {
        backup_id,
        host_id: opts.host.as_str().to_string(),
        display_name: opts.host.display_name().to_string(),
        config_path: config_path_str,
        backup_path: backup_path_str,
        before_sha256,
        after_sha256,
        created_new,
        installed_at: now_ms,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostConfigHealth {
    /// One of `"healthy"`, `"broken_binary"`, `"malformed"`, or `"not_installed"`.
    pub status: String,
    pub configured_command: Option<String>,
    pub detail: Option<String>,
}

fn is_disallowed_daemon_stem(path: &Path) -> bool {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    stem == "harness-daemon" || stem == "harness_daemon"
}

fn is_cowok_cli_stem(path: &Path) -> bool {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    stem == "cowok-design" || stem == "cowok_design"
}

/// Checks whether `path` is an existing regular executable whose filename stem is `cowok-design`
/// (or `cowok_design`). Combined with `validate_canonical_cowok_cli`, this blocks symlinks named
/// `cowok-design` that point to `harness-daemon`, `/bin/sh`, or any other binary.
pub fn is_valid_cowok_cli_binary(path: &Path) -> bool {
    if is_disallowed_daemon_stem(path) || !is_cowok_cli_stem(path) {
        return false;
    }
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    true
}

/// Excludes the running non-CLI daemon binary (e.g. `harness-daemon` or a renamed daemon binary)
/// by file identity `(dev, ino)` and fails closed on executable/metadata lookup errors.
/// `cowok-design` itself is the unified single binary serving both `up` and `mcp serve`.
fn is_same_file_as_running_daemon(canonical: &Path) -> bool {
    let Ok(cur_exe) = std::env::current_exe() else {
        return true;
    };
    let Ok(cur_canon) = fs::canonicalize(&cur_exe) else {
        return true;
    };
    if is_cowok_cli_stem(&cur_canon) {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let (Ok(cur_meta), Ok(cand_meta)) = (fs::metadata(&cur_canon), fs::metadata(canonical))
        else {
            return true;
        };
        cur_meta.dev() == cand_meta.dev() && cur_meta.ino() == cand_meta.ino()
    }
    #[cfg(not(unix))]
    {
        cur_canon == canonical
    }
}

/// Canonicalizes `candidate` FIRST (fail-closed) and verifies the resolved target is a valid
/// executable and NOT `harness-daemon` (defeats symlink `cowok-design -> harness-daemon` and
/// hardlinks/copies matching the running daemon's file identity).
fn validate_canonical_cowok_cli(candidate: &Path) -> Option<PathBuf> {
    let canonical = fs::canonicalize(candidate).ok()?;
    if is_valid_cowok_cli_binary(&canonical) && !is_same_file_as_running_daemon(&canonical) {
        Some(canonical)
    } else {
        None
    }
}

fn search_path_for_binary(name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        if dir.as_os_str().is_empty() || !dir.is_absolute() {
            continue;
        }
        let candidate = dir.join(name);
        if let Some(resolved) = resolve_stable_cli_command_path(&candidate) {
            return Some(resolved);
        }
    }
    None
}

#[cfg(unix)]
fn current_unix_euid() -> u32 {
    // SAFETY: `libc::geteuid()` takes no arguments and has no preconditions.
    unsafe { libc::geteuid() }
}

/// Checks whether `gid` is a sole-member Unix private group for `current_euid`
/// (fail-closed if user or group entry is missing, or if any other non-root user shares
/// `gid` as either a primary group in `/etc/passwd` or a supplementary member in `/etc/group`).
#[cfg(unix)]
pub fn is_sole_member_group_in_tables(
    gid: u32,
    current_euid: u32,
    passwd_text: &str,
    group_text: &str,
) -> bool {
    let mut current_username: Option<&str> = None;
    let mut other_user_shares_primary = false;

    for raw in passwd_text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut cols = line.split(':');
        let (Some(name), Some(_pw), Some(uid_s), Some(pgid_s)) =
            (cols.next(), cols.next(), cols.next(), cols.next())
        else {
            continue;
        };
        let (Ok(uid), Ok(pgid)) = (uid_s.parse::<u32>(), pgid_s.parse::<u32>()) else {
            continue;
        };
        if uid == current_euid {
            current_username = Some(name);
        } else if uid != 0 && pgid == gid {
            other_user_shares_primary = true;
        }
    }

    let Some(username) = current_username else {
        return false;
    };
    if other_user_shares_primary {
        return false;
    }

    let mut found_group = false;
    for raw in group_text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut cols = line.split(':');
        let (Some(_gname), Some(_gpw), Some(gid_s), Some(members_s)) =
            (cols.next(), cols.next(), cols.next(), cols.next())
        else {
            continue;
        };
        let Ok(grp_gid) = gid_s.parse::<u32>() else {
            continue;
        };
        if grp_gid != gid {
            continue;
        }
        found_group = true;
        for member in members_s.split(',') {
            let m = member.trim();
            if m.is_empty() {
                continue;
            }
            if m != "root" && m != username {
                return false;
            }
        }
    }

    found_group
}

#[cfg(unix)]
fn is_sole_member_group(gid: u32, current_euid: u32) -> bool {
    let Ok(passwd_text) = fs::read_to_string("/etc/passwd") else {
        return false;
    };
    let Ok(group_text) = fs::read_to_string("/etc/group") else {
        return false;
    };
    is_sole_member_group_in_tables(gid, current_euid, &passwd_text, &group_text)
}

#[cfg(unix)]
fn is_trusted_write_group(owner_uid: u32, gid: u32, current_euid: u32) -> bool {
    gid == 0
        || (cfg!(target_os = "macos") && gid == 80)
        || (owner_uid == current_euid && is_sole_member_group(gid, current_euid))
}

#[cfg(unix)]
fn is_trusted_dir_meta(meta: &fs::Metadata, current_euid: u32) -> bool {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    if !meta.is_dir() {
        return false;
    }
    let mode = meta.permissions().mode();
    if mode & 0o002 != 0 {
        return false;
    }
    if meta.uid() != current_euid && meta.uid() != 0 {
        return false;
    }
    if mode & 0o020 != 0 && !is_trusted_write_group(meta.uid(), meta.gid(), current_euid) {
        return false;
    }
    true
}

#[cfg(unix)]
fn is_trusted_file_meta(meta: &fs::Metadata, current_euid: u32) -> bool {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let mode = meta.permissions().mode();
    if mode & 0o002 != 0 {
        return false;
    }
    if meta.uid() != current_euid && meta.uid() != 0 {
        return false;
    }
    if mode & 0o020 != 0 && !is_trusted_write_group(meta.uid(), meta.gid(), current_euid) {
        return false;
    }
    true
}

#[cfg(unix)]
fn is_trusted_ancestor_chain(start: Option<&Path>, current_euid: u32) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Some(first) = start else {
        return false;
    };
    let mut cur = Some(first);
    while let Some(dir) = cur {
        let Ok(dmeta) = fs::symlink_metadata(dir) else {
            return false;
        };
        if dmeta.file_type().is_symlink() {
            if !is_os_root_symlink(dir) || dmeta.uid() != 0 {
                return false;
            }
            let Ok(target_meta) = fs::metadata(dir) else {
                return false;
            };
            if !is_trusted_dir_meta(&target_meta, current_euid) {
                return false;
            }
            let Ok(resolved_dir) = fs::canonicalize(dir) else {
                return false;
            };
            if !is_trusted_ancestor_chain(resolved_dir.parent(), current_euid) {
                return false;
            }
        } else if !is_trusted_dir_meta(&dmeta, current_euid) {
            return false;
        }
        cur = dir.parent();
    }
    true
}

fn is_trusted_daemon_cli_permissions(canonical: &Path) -> bool {
    #[cfg(unix)]
    {
        let current_euid = current_unix_euid();
        let Ok(meta) = fs::metadata(canonical) else {
            return false;
        };
        if !is_trusted_file_meta(&meta, current_euid) {
            return false;
        }
        is_trusted_ancestor_chain(canonical.parent(), current_euid)
    }
    #[cfg(not(unix))]
    {
        fs::symlink_metadata(canonical)
            .map(|m| !m.file_type().is_symlink())
            .unwrap_or(false)
    }
}

fn resolve_lexical_link_target(base_dir: &Path, target: &Path) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    let base_iter = if target.is_absolute() {
        None
    } else {
        Some(base_dir.components())
    };
    if let Some(comps) = base_iter {
        for comp in comps {
            match comp {
                Component::RootDir => out.push(Path::new("/")),
                Component::Prefix(p) => out.push(p.as_os_str()),
                Component::CurDir => {}
                Component::ParentDir => {
                    if !out.pop() {
                        return None;
                    }
                }
                Component::Normal(s) => out.push(s),
            }
        }
    }
    for comp in target.components() {
        match comp {
            Component::RootDir => out.push(Path::new("/")),
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                #[cfg(unix)]
                {
                    let Ok(meta) = fs::symlink_metadata(&out) else {
                        return None;
                    };
                    if meta.file_type().is_symlink()
                        || !is_trusted_dir_meta(&meta, current_unix_euid())
                    {
                        return None;
                    }
                }
                if !out.pop() {
                    return None;
                }
            }
            Component::Normal(s) => out.push(s),
        }
    }
    if out.is_absolute() {
        Some(out)
    } else {
        None
    }
}

const MAX_CLI_SYMLINK_HOPS: usize = 16;

fn is_trusted_symlink_chain(start: &Path, expected_canonical: &Path) -> bool {
    if !start.is_absolute()
        || start
            .components()
            .any(|c| matches!(c, Component::ParentDir))
        || !is_cowok_cli_stem(start)
    {
        return false;
    }
    let mut cur = start.to_path_buf();
    for _ in 0..=MAX_CLI_SYMLINK_HOPS {
        #[cfg(unix)]
        let current_euid = current_unix_euid();
        let Ok(meta) = fs::symlink_metadata(&cur) else {
            return false;
        };
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.uid() != current_euid && meta.uid() != 0 {
                return false;
            }
            if !is_trusted_ancestor_chain(cur.parent(), current_euid) {
                return false;
            }
        }
        if meta.file_type().is_symlink() {
            let Ok(target) = fs::read_link(&cur) else {
                return false;
            };
            let Some(parent) = cur.parent() else {
                return false;
            };
            let Some(next) = resolve_lexical_link_target(parent, &target) else {
                return false;
            };
            cur = next;
        } else {
            #[cfg(unix)]
            {
                if !is_trusted_file_meta(&meta, current_euid) {
                    return false;
                }
            }
            return fs::canonicalize(&cur).ok().as_deref() == Some(expected_canonical)
                && is_trusted_daemon_cli_permissions(expected_canonical);
        }
    }
    false
}

fn default_cli_bin_name() -> &'static str {
    if cfg!(windows) {
        "cowok-design.exe"
    } else {
        "cowok-design"
    }
}

fn standard_cli_candidates(bin_name: &str, include_user_local: bool) -> Vec<PathBuf> {
    #[cfg(not(windows))]
    {
        let mut std_candidates: Vec<PathBuf> = vec![
            PathBuf::from("/opt/homebrew/bin").join(bin_name),
            PathBuf::from("/usr/local/bin").join(bin_name),
            PathBuf::from("/Applications/Cowok Design.app/Contents/MacOS").join(bin_name),
        ];
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            std_candidates.push(home.join(".cowok-design/bin").join(bin_name));
            std_candidates.push(
                home.join("Applications/Cowok Design.app/Contents/MacOS")
                    .join(bin_name),
            );
            if include_user_local {
                std_candidates.push(home.join(".local/bin").join(bin_name));
            }
        }
        std_candidates
    }
    #[cfg(windows)]
    {
        let _ = include_user_local;
        let mut std_candidates = Vec::new();
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            std_candidates.push(local_app_data.join("Cowok Design").join(bin_name));
        }
        if let Some(program_files) = std::env::var_os("ProgramFiles").map(PathBuf::from) {
            std_candidates.push(program_files.join("Cowok Design").join(bin_name));
        }
        if let Some(user_profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            std_candidates.push(
                user_profile
                    .join(".cowok-design")
                    .join("bin")
                    .join(bin_name),
            );
        }
        std_candidates
    }
}

fn resolve_stable_cli_command_path_with_aliases(
    candidate: &Path,
    aliases: &[PathBuf],
) -> Option<PathBuf> {
    if !candidate.is_absolute() {
        return None;
    }
    let canonical = validate_canonical_cowok_cli(candidate)?;
    if !is_trusted_daemon_cli_permissions(&canonical) {
        return None;
    }
    if !is_trusted_symlink_chain(candidate, &canonical) {
        return None;
    }
    for alias in aliases {
        if is_trusted_symlink_chain(alias, &canonical) {
            return Some(alias.clone());
        }
    }
    let is_symlink = fs::symlink_metadata(candidate)
        .ok()
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    if is_symlink {
        return Some(candidate.to_path_buf());
    }
    Some(canonical)
}

/// Validates `candidate` via canonicalization, trusted ownership/ancestor permissions, and full
/// symlink-hop verification (rejecting `harness-daemon`, non-executables, and untrusted paths),
/// then preserves a trusted stable symlink alias (e.g. Homebrew `/opt/homebrew/bin/cowok-design`
/// or `~/.cowok-design/bin/cowok-design`) so package upgrades do not break saved MCP configs.
pub fn resolve_stable_cli_command_path(candidate: &Path) -> Option<PathBuf> {
    let aliases = standard_cli_candidates(default_cli_bin_name(), true);
    resolve_stable_cli_command_path_with_aliases(candidate, &aliases)
}

fn validate_trusted_daemon_cli(candidate: &Path) -> Option<PathBuf> {
    if !candidate.is_absolute() {
        return None;
    }
    let canonical = validate_canonical_cowok_cli(candidate)?;
    if !is_same_file_as_running_daemon(&canonical)
        && is_trusted_daemon_cli_permissions(&canonical)
        && is_trusted_symlink_chain(candidate, &canonical)
    {
        Some(canonical)
    } else {
        None
    }
}

/// Computes candidate sibling paths for a `cowok-design` CLI binary relative to `exe`:
/// - `parent/{bin_name}` (Tauri sidecar & `target/{debug,release}/<bin>`)
/// - `parent.parent()/{bin_name}` (legacy Cargo `target/{debug,release}/deps/<test>`)
/// - `target/<profile>/{bin_name}` ONLY for Cargo 1.94+ `target/<profile>/build/<pkg>/<hash>/out/<bin>`
pub fn exe_sibling_cli_candidates(exe: &Path, bin_name: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Some(parent) = exe.parent() else {
        return out;
    };
    out.push(parent.join(bin_name));
    if let Some(grand) = parent.parent() {
        out.push(grand.join(bin_name));
    }
    if parent.file_name().and_then(|s| s.to_str()) == Some("out") {
        if let Some(profile_dir) = parent
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .filter(|build_dir| build_dir.file_name().and_then(|s| s.to_str()) == Some("build"))
            .and_then(Path::parent)
        {
            out.push(profile_dir.join(bin_name));
        }
    }
    out
}

fn resolve_cowok_cli_binary_inner(search_path: bool) -> Result<PathBuf, HostInstallError> {
    // Non-Unix ACL checks are not yet implemented for daemon self-verification; fail closed.
    if !search_path && !cfg!(unix) {
        return Err(HostInstallError::CliBinaryNotFound);
    }
    let validator: fn(&Path) -> Option<PathBuf> = if search_path {
        resolve_stable_cli_command_path
    } else {
        validate_trusted_daemon_cli
    };
    // 1. Explicit override (also used by deterministic tests)
    if let Some(explicit_os) = std::env::var_os("COWOK_CLI_BIN") {
        if !explicit_os.is_empty() {
            if !search_path {
                let s = explicit_os
                    .to_str()
                    .ok_or(HostInstallError::CliBinaryNotFound)?;
                if s.trim() != s {
                    return Err(HostInstallError::CliBinaryNotFound);
                }
                return validator(Path::new(&explicit_os))
                    .ok_or(HostInstallError::CliBinaryNotFound);
            }
            let s = explicit_os
                .to_str()
                .ok_or(HostInstallError::CliBinaryNotFound)?;
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return validator(Path::new(trimmed)).ok_or(HostInstallError::CliBinaryNotFound);
            }
        }
    }

    let bin_name = default_cli_bin_name();

    // 2. Current executable ONLY when canonicalized target IS cowok-design
    if let Ok(exe) = std::env::current_exe() {
        if let Some(resolved_exe) = validator(&exe) {
            if is_cowok_cli_stem(&resolved_exe) {
                return Ok(resolved_exe);
            }
        }
        // 3. Sibling binary (covers Tauri sidecar, target/{debug,release}/deps & build/<pkg>/<hash>/out)
        for candidate in exe_sibling_cli_candidates(&exe, bin_name) {
            if let Some(found) = validator(&candidate) {
                return Ok(found);
            }
        }
    }

    // 4. PATH lookup (ONLY for general CLI lookup, never for daemon self-verification)
    if search_path {
        if let Some(found) = search_path_for_binary(bin_name) {
            return Ok(found);
        }
    }

    // 5. Standard desktop/CLI install locations
    for candidate in standard_cli_candidates(bin_name, search_path) {
        if let Some(found) = validator(&candidate) {
            return Ok(found);
        }
    }

    Err(HostInstallError::CliBinaryNotFound)
}

/// Resolves a real, executable `cowok-design` CLI binary path.
/// Canonicalizes before validating; never returns `harness-daemon` or a bare command name.
pub fn resolve_cowok_cli_binary() -> Result<PathBuf, HostInstallError> {
    resolve_cowok_cli_binary_inner(true)
}

/// Resolves a trusted `cowok-design` binary for daemon-owned execution without searching `PATH`.
pub fn resolve_trusted_daemon_cli_binary() -> Result<PathBuf, HostInstallError> {
    resolve_cowok_cli_binary_inner(false)
}

fn check_configured_command_health(command: &str, args: &[String]) -> HostConfigHealth {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_EMPTY_COMMAND".to_string()),
        };
    }
    let cmd_path = Path::new(trimmed);
    if !cmd_path.is_absolute() {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_RELATIVE_COMMAND".to_string()),
        };
    }
    let Some(canonical) = fs::canonicalize(cmd_path).ok() else {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_BINARY_NOT_FOUND".to_string()),
        };
    };
    if is_disallowed_daemon_stem(&canonical) {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_POINTS_TO_DAEMON".to_string()),
        };
    }
    if !is_valid_cowok_cli_binary(&canonical) || is_same_file_as_running_daemon(&canonical) {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_INVALID_BINARY".to_string()),
        };
    }
    if !is_trusted_daemon_cli_permissions(&canonical)
        || !is_trusted_symlink_chain(cmd_path, &canonical)
    {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_UNTRUSTED_BINARY".to_string()),
        };
    }
    let ordered_mcp_serve = args.len() >= 2
        && args[0] == "mcp"
        && args[1] == "serve"
        && (args.len() == 2
            || (args.len() == 4 && args[2] == "--workspace" && !args[3].trim().is_empty()));
    if !ordered_mcp_serve {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_INVALID_LAUNCH_ARGS".to_string()),
        };
    }
    let Some(configured_cmd) = canonical.to_str().map(str::to_string) else {
        return HostConfigHealth {
            status: "broken_binary".to_string(),
            configured_command: None,
            detail: Some("HOST_CONFIG_NON_UTF8_PATH".to_string()),
        };
    };
    HostConfigHealth {
        status: "healthy".to_string(),
        configured_command: Some(configured_cmd),
        detail: None,
    }
}

type CodexTomlEntry = (String, Vec<String>, bool);

/// Inspects a host's real MCP config file on disk (openat O_NOFOLLOW | O_NONBLOCK, regular file,
/// 1 MiB cap, structural TOML parser) and verifies launch path, disabled flags, transport, and args.
pub fn inspect_host_config_health(host: HostClientId, config_path: &Path) -> HostConfigHealth {
    let file = match open_read_nofollow(config_path) {
        Ok(Some(f)) => f,
        Ok(None) => {
            return HostConfigHealth {
                status: "not_installed".to_string(),
                configured_command: None,
                detail: None,
            };
        }
        Err(HostInstallError::SymlinkRejected { .. }) => {
            return HostConfigHealth {
                status: "malformed".to_string(),
                configured_command: None,
                detail: Some("HOST_CONFIG_SYMLINK_REJECTED".to_string()),
            };
        }
        Err(HostInstallError::MalformedConfig { .. }) => {
            return HostConfigHealth {
                status: "malformed".to_string(),
                configured_command: None,
                detail: Some("HOST_CONFIG_NOT_REGULAR_FILE".to_string()),
            };
        }
        Err(_) => {
            return HostConfigHealth {
                status: "malformed".to_string(),
                configured_command: None,
                detail: Some("HOST_CONFIG_READ_ERROR".to_string()),
            };
        }
    };
    let mut raw_bytes = Vec::new();
    if let Err(err) = file
        .take((MAX_HOST_CONFIG_BYTES as u64) + 1)
        .read_to_end(&mut raw_bytes)
    {
        return HostConfigHealth {
            status: "malformed".to_string(),
            configured_command: None,
            detail: Some(format!("Failed to read config: {err}")),
        };
    }
    if raw_bytes.len() > MAX_HOST_CONFIG_BYTES {
        return HostConfigHealth {
            status: "malformed".to_string(),
            configured_command: None,
            detail: Some(format!(
                "Host config exceeds {MAX_HOST_CONFIG_BYTES} byte limit."
            )),
        };
    }
    let raw = match String::from_utf8(raw_bytes) {
        Ok(s) => s,
        Err(err) => {
            return HostConfigHealth {
                status: "malformed".to_string(),
                configured_command: None,
                detail: Some(format!("Host config is not valid UTF-8: {err}")),
            };
        }
    };
    if raw.trim().is_empty() {
        return HostConfigHealth {
            status: "not_installed".to_string(),
            configured_command: None,
            detail: None,
        };
    }

    match host.config_format() {
        HostConfigFormat::Json => {
            let parsed: serde_json::Value = match serde_json::from_str(&raw) {
                Ok(v) => v,
                Err(_) => {
                    return HostConfigHealth {
                        status: "malformed".to_string(),
                        configured_command: None,
                        detail: Some("HOST_CONFIG_INVALID_JSON".to_string()),
                    };
                }
            };
            if !parsed.is_object() {
                return HostConfigHealth {
                    status: "malformed".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_INVALID_ROOT".to_string()),
                };
            }
            let container = host.json_servers_container_key();
            let Some(container_val) = parsed.get(container) else {
                return HostConfigHealth {
                    status: "not_installed".to_string(),
                    configured_command: None,
                    detail: None,
                };
            };
            if !container_val.is_object() {
                return HostConfigHealth {
                    status: "malformed".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_INVALID_CONTAINER".to_string()),
                };
            }
            let Some(entry) = container_val.get(COWOK_SERVER_KEY) else {
                return HostConfigHealth {
                    status: "not_installed".to_string(),
                    configured_command: None,
                    detail: None,
                };
            };
            if !entry.is_object() {
                return HostConfigHealth {
                    status: "malformed".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_INVALID_ENTRY".to_string()),
                };
            }
            let type_ok = match host {
                HostClientId::Opencode => {
                    entry.get("type").and_then(serde_json::Value::as_str) == Some("local")
                }
                HostClientId::VsCode => {
                    entry.get("type").and_then(serde_json::Value::as_str) == Some("stdio")
                }
                HostClientId::ClaudeDesktop | HostClientId::Windsurf => entry.get("type").is_none(),
                HostClientId::Antigravity
                | HostClientId::ClaudeCode
                | HostClientId::Cursor
                | HostClientId::CowokAi => match entry.get("type") {
                    None => true,
                    Some(v) => v.as_str() == Some("stdio"),
                },
                HostClientId::Codex => false,
            };
            if !type_ok {
                return HostConfigHealth {
                    status: "malformed".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_INVALID_TRANSPORT_TYPE".to_string()),
                };
            }
            let is_disabled = match entry.get("disabled") {
                Some(serde_json::Value::Bool(b)) => *b,
                Some(_) => {
                    return HostConfigHealth {
                        status: "malformed".to_string(),
                        configured_command: None,
                        detail: Some("HOST_CONFIG_INVALID_DISABLED_FLAG".to_string()),
                    };
                }
                None => false,
            } || match entry.get("enabled") {
                Some(serde_json::Value::Bool(e)) => !*e,
                Some(_) => {
                    return HostConfigHealth {
                        status: "malformed".to_string(),
                        configured_command: None,
                        detail: Some("HOST_CONFIG_INVALID_ENABLED_FLAG".to_string()),
                    };
                }
                None => false,
            };
            if is_disabled {
                return HostConfigHealth {
                    status: "broken_binary".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_DISABLED".to_string()),
                };
            }
            let (cmd_opt, launch_args) = if host == HostClientId::Opencode {
                match entry.get("command") {
                    Some(serde_json::Value::Array(arr)) => {
                        let mut out = Vec::with_capacity(arr.len());
                        for x in arr {
                            let Some(item) = x.as_str() else {
                                return HostConfigHealth {
                                    status: "malformed".to_string(),
                                    configured_command: None,
                                    detail: Some("HOST_CONFIG_INVALID_ARGS_TYPE".to_string()),
                                };
                            };
                            if item.trim().is_empty() {
                                return HostConfigHealth {
                                    status: "malformed".to_string(),
                                    configured_command: None,
                                    detail: Some("HOST_CONFIG_INVALID_COMMAND_TYPE".to_string()),
                                };
                            }
                            out.push(item.to_string());
                        }
                        let mut iter = out.into_iter();
                        let cmd = iter.next();
                        (cmd, iter.collect())
                    }
                    Some(_) => {
                        return HostConfigHealth {
                            status: "malformed".to_string(),
                            configured_command: None,
                            detail: Some("HOST_CONFIG_INVALID_COMMAND_TYPE".to_string()),
                        };
                    }
                    None => (None, Vec::new()),
                }
            } else {
                match entry.get("command") {
                    Some(serde_json::Value::String(s)) => {
                        let args = match entry.get("args") {
                            Some(serde_json::Value::Array(arr)) => {
                                let mut out = Vec::with_capacity(arr.len());
                                for x in arr {
                                    let Some(item) = x.as_str() else {
                                        return HostConfigHealth {
                                            status: "malformed".to_string(),
                                            configured_command: None,
                                            detail: Some(
                                                "HOST_CONFIG_INVALID_ARGS_TYPE".to_string(),
                                            ),
                                        };
                                    };
                                    out.push(item.to_string());
                                }
                                out
                            }
                            Some(_) => {
                                return HostConfigHealth {
                                    status: "malformed".to_string(),
                                    configured_command: None,
                                    detail: Some("HOST_CONFIG_INVALID_ARGS_TYPE".to_string()),
                                };
                            }
                            None => Vec::new(),
                        };
                        (Some(s.clone()), args)
                    }
                    Some(_) => {
                        return HostConfigHealth {
                            status: "malformed".to_string(),
                            configured_command: None,
                            detail: Some("HOST_CONFIG_INVALID_COMMAND_TYPE".to_string()),
                        };
                    }
                    None => (None, Vec::new()),
                }
            };
            match cmd_opt {
                Some(cmd) => check_configured_command_health(&cmd, &launch_args),
                None => HostConfigHealth {
                    status: "malformed".to_string(),
                    configured_command: None,
                    detail: Some("HOST_CONFIG_MISSING_COMMAND".to_string()),
                },
            }
        }
        HostConfigFormat::Toml => match TomlStructuralParser::new(&raw).parse_codex_cowok_entry() {
            Err(code) => HostConfigHealth {
                status: "malformed".to_string(),
                configured_command: None,
                detail: Some(code.to_string()),
            },
            Ok(None) => HostConfigHealth {
                status: "not_installed".to_string(),
                configured_command: None,
                detail: None,
            },
            Ok(Some((_cmd, _args, true))) => HostConfigHealth {
                status: "broken_binary".to_string(),
                configured_command: None,
                detail: Some("HOST_CONFIG_DISABLED".to_string()),
            },
            Ok(Some((cmd, launch_args, false))) => {
                check_configured_command_health(&cmd, &launch_args)
            }
        },
    }
}

/// Renders a copyable JSON/TOML configuration snippet and optional CLI command for `host`.
pub fn render_host_config_snippet(
    host: HostClientId,
    server_command: &str,
    server_args: &[String],
) -> (String, Option<String>) {
    let snippet = match host.config_format() {
        HostConfigFormat::Json => {
            let entry = build_json_host_entry(host, server_command, server_args);
            let wrapper = serde_json::json!({
                host.json_servers_container_key(): {
                    COWOK_SERVER_KEY: entry
                }
            });
            serde_json::to_string_pretty(&wrapper).unwrap_or_default()
        }
        HostConfigFormat::Toml => {
            let args_fmt = server_args
                .iter()
                .map(|a| format!("\"{}\"", escape_toml_string(a)))
                .collect::<Vec<_>>()
                .join(", ");
            format!(
                "[mcp_servers.{COWOK_TOML_KEY}]\ncommand = \"{}\"\nargs = [{args_fmt}]",
                escape_toml_string(server_command)
            )
        }
    };

    let cli_args = server_args.join(" ");
    let cli_cmd = match host {
        HostClientId::Antigravity => Some(format!(
            "agy mcp add {COWOK_SERVER_KEY} -- \"{server_command}\" {cli_args}"
        )),
        HostClientId::ClaudeCode => Some(format!(
            "claude mcp add {COWOK_SERVER_KEY} --scope user -- \"{server_command}\" {cli_args}"
        )),
        _ => None,
    };
    (snippet, cli_cmd)
}

/// Restores a host configuration file atomically from a verified SHA-256 backup.
pub fn rollback_host_install(
    host: HostClientId,
    config_path: &Path,
    backup_path: &Path,
    expected_before_sha256: &str,
) -> Result<HostRollbackReceipt, HostInstallError> {
    reject_symlinks_in_path(config_path)?;
    reject_symlinks_in_path(backup_path)?;

    let backup_dir = backup_path.parent().ok_or_else(|| {
        HostInstallError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Backup path has no parent directory for advisory lock",
        ))
    })?;
    let lock_path = backup_dir.join(format!(".{}.install.lock", host.as_str()));
    let _lock = AdvisoryFileLock::acquire(&lock_path)?;

    let Some(mut backup_file) = open_read_nofollow(backup_path)? else {
        return Err(HostInstallError::BackupNotFound {
            path: backup_path.display().to_string(),
        });
    };
    let mut backup_bytes = Vec::new();
    backup_file.read_to_end(&mut backup_bytes)?;

    let actual_sha = sha256_hex(&backup_bytes);
    if actual_sha != expected_before_sha256 {
        return Err(HostInstallError::ChecksumMismatch {
            backup_path: backup_path.display().to_string(),
            expected: expected_before_sha256.to_string(),
            actual: actual_sha,
        });
    }

    if backup_bytes.is_empty() {
        // Config file did not exist prior to install (empty backup): verify non-symlink and unlink
        // rather than writing a 0-byte corrupt JSON/TOML file.
        match fs::symlink_metadata(config_path) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(HostInstallError::SymlinkRejected {
                        path: config_path.display().to_string(),
                    });
                }
                fs::remove_file(config_path)?;
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(HostInstallError::Io(err)),
        }
    } else {
        write_atomic_nofollow(config_path, &backup_bytes)?;
    }

    Ok(HostRollbackReceipt {
        host_id: host.as_str().to_string(),
        config_path: config_path.display().to_string(),
        backup_path: backup_path.display().to_string(),
        restored_sha256: actual_sha,
        rolled_back_at: Utc::now().timestamp_millis(),
    })
}
