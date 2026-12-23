// @story 19.3
// @implements AC-01, AC-02, AC-05
use std::ffi::OsStr;
use std::fmt::{self, Write as _};
use std::os::fd::OwnedFd;
use std::path::{Component, Path};

use domain::HarnessError;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::fs_jail;

/// Maximum lines returned by `cowok_workspace_files` `read`.
pub const MAX_WORKSPACE_READ_LINES: usize = 400;
/// Maximum UTF-8 bytes returned by `cowok_workspace_files` `read` (64 KiB).
pub const MAX_WORKSPACE_READ_BYTES: usize = 64 * 1024;
/// Maximum matches returned by `cowok_workspace_files` `grep`.
pub const MAX_WORKSPACE_GREP_MATCHES: usize = 50;

const MAX_WORKSPACE_LIST_ENTRIES: usize = 200;
const MAX_WORKSPACE_GREP_FILE_BYTES: usize = 256 * 1024;
const MAX_WORKSPACE_READ_SOURCE_BYTES: usize = 1024 * 1024;
const MAX_GREP_DIRS_VISITED: usize = 2_000;
const MAX_GREP_FILES_SCANNED: usize = 2_000;
const MAX_GREP_DEPTH: usize = 16;
const MAX_GREP_SNIPPET_BYTES: usize = 512;
const NONCE_BYTES_LEN: usize = 16;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilesRequest {
    pub action: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub start_line: Option<usize>,
    #[serde(default)]
    pub max_lines: Option<usize>,
    #[serde(default)]
    pub max_matches: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilesError {
    pub code: String,
    pub message: String,
}

impl WorkspaceFilesError {
    fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for WorkspaceFilesError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for WorkspaceFilesError {}

/// Hard-deny secrets, credentials, key material, daemon locks, and VCS/agent internals (case-insensitive per segment).
pub fn is_denied_secret_or_vcs_path(rel_path: &str) -> bool {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() {
        return false;
    }
    trimmed.split(['/', '\\']).any(|seg| {
        if seg.is_empty() || seg == "." {
            return false;
        }
        let lower = seg.to_ascii_lowercase();
        matches!(
            lower.as_str(),
            ".cowok-design"
                | ".git"
                | ".env"
                | ".envrc"
                | ".ssh"
                | ".aws"
                | ".gnupg"
                | ".kube"
                | ".npmrc"
                | ".pypirc"
                | ".netrc"
                | ".docker"
                | "daemon.lock"
        ) || lower.starts_with(".env.")
            || lower.starts_with("id_rsa")
            || lower.starts_with("id_ed25519")
            || lower.starts_with("id_ecdsa")
            || lower.starts_with("id_dsa")
            || lower.contains("secret")
            || lower.contains("oauth")
            || lower.contains("token")
            || lower.ends_with(".pem")
            || lower.ends_with(".key")
            || lower.ends_with(".p12")
            || lower.ends_with(".pfx")
            || lower.ends_with(".jks")
            || lower.ends_with(".keystore")
            || lower.starts_with("vault")
            || lower.starts_with("credentials")
    })
}

fn has_windows_drive_prefix(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn validate_relative_path(
    raw: Option<&str>,
    allow_empty: bool,
) -> Result<Vec<String>, WorkspaceFilesError> {
    let Some(raw_str) = raw else {
        return if allow_empty {
            Ok(Vec::new())
        } else {
            Err(WorkspaceFilesError::new(
                "INVALID_PATH",
                "A relative path is required for 'read'.",
            ))
        };
    };
    if raw_str.contains('\0') {
        return Err(WorkspaceFilesError::new(
            "PATH_TRAVERSAL_DENIED",
            "Path must not contain NUL bytes.",
        ));
    }
    let trimmed = raw_str.trim();
    if trimmed.is_empty() || trimmed == "." {
        return if allow_empty {
            Ok(Vec::new())
        } else {
            Err(WorkspaceFilesError::new(
                "INVALID_PATH",
                "A relative file path is required for 'read'.",
            ))
        };
    }
    if trimmed.contains('\\') {
        return Err(WorkspaceFilesError::new(
            "PATH_TRAVERSAL_DENIED",
            "Backslash path separators are not allowed.",
        ));
    }
    if trimmed.starts_with('/')
        || Path::new(trimmed).is_absolute()
        || has_windows_drive_prefix(trimmed)
    {
        return Err(WorkspaceFilesError::new(
            "PATH_TRAVERSAL_DENIED",
            format!("Absolute path '{trimmed}' is not allowed inside the project jail."),
        ));
    }
    if Path::new(trimmed).components().any(|comp| {
        matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(WorkspaceFilesError::new(
            "PATH_TRAVERSAL_DENIED",
            format!("Path traversal is not allowed in '{trimmed}'."),
        ));
    }

    let mut segments = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(WorkspaceFilesError::new(
                "PATH_TRAVERSAL_DENIED",
                format!("Parent traversal ('..') is not allowed in '{trimmed}'."),
            ));
        }
        segments.push(seg.to_string());
    }

    if segments.is_empty() {
        return if allow_empty {
            Ok(Vec::new())
        } else {
            Err(WorkspaceFilesError::new(
                "INVALID_PATH",
                "A relative file path is required for 'read'.",
            ))
        };
    }

    let normalized = segments.join("/");
    if is_denied_secret_or_vcs_path(&normalized) {
        return Err(WorkspaceFilesError::new(
            "SECRET_PATH_DENIED",
            format!("Access to sensitive or VCS path '{normalized}' is denied."),
        ));
    }

    Ok(segments)
}

fn map_fs_jail_error(err: HarnessError) -> WorkspaceFilesError {
    match err {
        HarnessError::PathTraversalDenied { path } => WorkspaceFilesError::new(
            "PATH_TRAVERSAL_DENIED",
            format!("Path traversal denied for '{path}'."),
        ),
        HarnessError::BoundaryViolation { reason } => {
            let lower = reason.to_ascii_lowercase();
            let code = if lower.contains("hardlink") {
                "HARDLINK_DENIED"
            } else if lower.contains("symlink")
                || lower.contains("eloop")
                || lower.contains("too many levels of symbolic links")
            {
                "SYMLINK_DENIED"
            } else if lower.contains("non-regular") {
                "NON_REGULAR_FILE_DENIED"
            } else {
                "FS_JAIL_VIOLATION"
            };
            WorkspaceFilesError::new(code, reason)
        }
        HarnessError::ValidationFailed { reason } => {
            let code = if reason.starts_with("READ_FILE_TOO_LARGE") {
                "FILE_TOO_LARGE"
            } else if reason.starts_with("DIR_NOT_FOUND")
                || reason.contains("No such file or directory")
                || reason.contains("(os error 2)")
            {
                "NOT_FOUND"
            } else if reason.contains("Not a directory") || reason.contains("(os error 20)") {
                "NOT_A_DIRECTORY"
            } else if reason.contains("Is a directory") || reason.contains("(os error 21)") {
                "IS_A_DIRECTORY"
            } else {
                "WORKSPACE_FS_ERROR"
            };
            WorkspaceFilesError::new(code, reason)
        }
        other => WorkspaceFilesError::new("WORKSPACE_FS_ERROR", other.to_string()),
    }
}

fn walk_dir_segments_nofollow(
    root_fd: &OwnedFd,
    segments: &[String],
) -> Result<Option<OwnedFd>, WorkspaceFilesError> {
    if segments.is_empty() {
        return Ok(None);
    }
    let mut cur_fd: Option<OwnedFd> = None;
    for seg in segments {
        let parent_ref = cur_fd.as_ref().unwrap_or(root_fd);
        let next_fd = match fs_jail::open_child_dir_fd_nofollow(parent_ref, OsStr::new(seg)) {
            Ok(Some(fd)) => fd,
            Ok(None) => {
                return Err(WorkspaceFilesError::new(
                    "NOT_FOUND",
                    format!(
                        "Directory '{}' was not found inside project root.",
                        segments.join("/")
                    ),
                ));
            }
            Err(err) => {
                let mapped = map_fs_jail_error(err);
                if mapped.code == "FS_JAIL_VIOLATION"
                    && !fs_jail::check_child_non_symlink_in_dir_fd(parent_ref, OsStr::new(seg))
                {
                    return Err(WorkspaceFilesError::new(
                        "SYMLINK_DENIED",
                        format!("Symlink directory traversal denied at '{seg}'."),
                    ));
                }
                return Err(mapped);
            }
        };
        cur_fd = Some(next_fd);
    }
    Ok(cur_fd)
}

fn join_rel(prefix: &str, name: &str) -> String {
    if prefix.is_empty() {
        name.to_string()
    } else {
        format!("{prefix}/{name}")
    }
}

fn display_rel(segments: &[String]) -> String {
    if segments.is_empty() {
        ".".to_string()
    } else {
        segments.join("/")
    }
}

fn decode_utf8_text_or_deny_binary(
    bytes: &[u8],
    rel_path: &str,
) -> Result<String, WorkspaceFilesError> {
    if bytes.contains(&0) {
        return Err(WorkspaceFilesError::new(
            "BINARY_FILE_DENIED",
            format!("Refusing to read binary file '{rel_path}' (contains NUL byte)."),
        ));
    }
    std::str::from_utf8(bytes).map(str::to_string).map_err(|_| {
        WorkspaceFilesError::new(
            "BINARY_FILE_DENIED",
            format!("Refusing to read non-UTF-8 binary file '{rel_path}'."),
        )
    })
}

fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> (&str, bool) {
    if input.len() <= max_bytes {
        return (input, false);
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    (&input[..end], true)
}

fn generate_untrusted_nonce() -> String {
    let mut bytes = [0u8; NONCE_BYTES_LEN];
    OsRng.fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(NONCE_BYTES_LEN * 2);
    for b in bytes {
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn find_ascii_case_insensitive(haystack: &str, needle: &str, from: usize) -> Option<usize> {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || from >= h.len() || n.len() > h.len() - from {
        return None;
    }
    let last = h.len() - n.len();
    let mut i = from;
    while i <= last {
        if h[i..i + n.len()].eq_ignore_ascii_case(n) {
            return Some(i);
        }
        i += 1;
        while i <= last && !haystack.is_char_boundary(i) {
            i += 1;
        }
    }
    None
}

fn neutralize_closing_untrusted_tag(text: &str) -> String {
    let needle = "</untrusted_data";
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    while let Some(pos) = find_ascii_case_insensitive(text, needle, cursor) {
        out.push_str(&text[cursor..pos]);
        out.push_str("&lt;/untrusted_data");
        cursor = pos + needle.len();
    }
    out.push_str(&text[cursor..]);
    out
}

fn wrap_untrusted_workspace_file(text: &str, nonce: &str) -> String {
    let safe_body = neutralize_closing_untrusted_tag(text);
    format!(
        "<untrusted_data label=\"workspace_file\" nonce=\"{nonce}\">\n{safe_body}\n</untrusted_data>"
    )
}

fn execute_list(
    root_fd: &OwnedFd,
    req: &WorkspaceFilesRequest,
) -> Result<Value, WorkspaceFilesError> {
    let segments = validate_relative_path(req.path.as_deref(), true)?;
    let rel_prefix = if segments.is_empty() {
        String::new()
    } else {
        segments.join("/")
    };
    let rel_label = display_rel(&segments);
    let owned_dir = walk_dir_segments_nofollow(root_fd, &segments)?;
    let dir_ref = owned_dir.as_ref().unwrap_or(root_fd);

    let mut raw_entries =
        fs_jail::read_dir_fd_nofollow(dir_ref, &rel_label).map_err(map_fs_jail_error)?;
    raw_entries.sort_by(|a, b| a.name.cmp(&b.name));

    let mut entries = Vec::new();
    let mut truncated = false;
    for entry in raw_entries {
        if entry.is_symlink || (!entry.is_dir && !entry.is_file) {
            continue;
        }
        let name = entry.name.to_string_lossy().into_owned();
        let entry_rel = join_rel(&rel_prefix, &name);
        if is_denied_secret_or_vcs_path(&entry_rel) {
            continue;
        }
        if entries.len() >= MAX_WORKSPACE_LIST_ENTRIES {
            truncated = true;
            break;
        }
        entries.push(json!({
            "name": name,
            "path": entry_rel,
            "kind": if entry.is_dir { "dir" } else { "file" },
        }));
    }

    Ok(json!({
        "action": "list",
        "path": rel_label,
        "entryCount": entries.len(),
        "truncated": truncated,
        "entries": entries,
    }))
}

fn execute_read(
    root_fd: &OwnedFd,
    req: &WorkspaceFilesRequest,
) -> Result<Value, WorkspaceFilesError> {
    let segments = validate_relative_path(req.path.as_deref(), false)?;
    let rel_display = segments.join("/");
    let (leaf, parent_segments) = segments.split_last().ok_or_else(|| {
        WorkspaceFilesError::new(
            "INVALID_PATH",
            "A relative file path is required for 'read'.",
        )
    })?;
    let owned_parent = walk_dir_segments_nofollow(root_fd, parent_segments)?;
    let parent_ref = owned_parent.as_ref().unwrap_or(root_fd);
    let leaf_os = OsStr::new(leaf);

    if !fs_jail::check_child_non_symlink_in_dir_fd(parent_ref, leaf_os) {
        // Re-check solely via O_NOFOLLOW openat to distinguish ELOOP from ENOENT without following symlinks.
        return match fs_jail::read_file_in_dir_fd(parent_ref, leaf_os, 1) {
            Err(err) => Err(map_fs_jail_error(err)),
            Ok(_) => Err(WorkspaceFilesError::new(
                "SYMLINK_DENIED",
                format!("Refusing to read symlink or inaccessible path '{rel_display}'."),
            )),
        };
    }

    let bytes = fs_jail::read_file_in_dir_fd(parent_ref, leaf_os, MAX_WORKSPACE_READ_SOURCE_BYTES)
        .map_err(map_fs_jail_error)?;
    let text = decode_utf8_text_or_deny_binary(&bytes, &rel_display)?;

    let start_line = req.start_line.unwrap_or(1).max(1);
    let max_lines = req
        .max_lines
        .unwrap_or(MAX_WORKSPACE_READ_LINES)
        .clamp(1, MAX_WORKSPACE_READ_LINES);

    let all_lines: Vec<&str> = text.lines().collect();
    let total_lines = all_lines.len();
    let start_idx = start_line.saturating_sub(1).min(total_lines);
    let end_idx = start_idx.saturating_add(max_lines).min(total_lines);
    let selected = &all_lines[start_idx..end_idx];
    let joined = selected.join("\n");

    let truncated_by_lines = end_idx < total_lines;
    let (bounded, truncated_by_bytes) = truncate_utf8_bytes(&joined, MAX_WORKSPACE_READ_BYTES);
    let truncated = truncated_by_lines || truncated_by_bytes;

    let nonce = generate_untrusted_nonce();
    let wrapped = wrap_untrusted_workspace_file(bounded, &nonce);

    Ok(json!({
        "action": "read",
        "path": rel_display,
        "startLine": start_line,
        "endLine": if selected.is_empty() { start_idx } else { start_idx + selected.len() },
        "lineCount": bounded.lines().count(),
        "totalLines": total_lines,
        "byteLength": bounded.len(),
        "truncated": truncated,
        "truncatedByLines": truncated_by_lines,
        "truncatedByBytes": truncated_by_bytes,
        "nonce": nonce,
        "content": wrapped,
    }))
}

fn execute_grep(
    root_fd: &OwnedFd,
    req: &WorkspaceFilesRequest,
) -> Result<Value, WorkspaceFilesError> {
    let raw_query = req.query.as_deref().unwrap_or("");
    if raw_query.is_empty() || raw_query.contains('\0') {
        return Err(WorkspaceFilesError::new(
            "INVALID_QUERY",
            "A non-empty query without NUL bytes is required for 'grep'.",
        ));
    }
    let query_lower = raw_query.to_lowercase();
    let max_matches = req
        .max_matches
        .unwrap_or(MAX_WORKSPACE_GREP_MATCHES)
        .clamp(1, MAX_WORKSPACE_GREP_MATCHES);

    let segments = validate_relative_path(req.path.as_deref(), true)?;
    let start_rel = if segments.is_empty() {
        String::new()
    } else {
        segments.join("/")
    };
    let rel_label = display_rel(&segments);
    let owned_start = walk_dir_segments_nofollow(root_fd, &segments)?;

    let nonce = generate_untrusted_nonce();
    let mut matches: Vec<Value> = Vec::new();
    let mut dirs_visited = 0usize;
    let mut files_scanned = 0usize;
    let mut skipped_files = 0usize;
    let mut truncated = false;

    let mut stack: Vec<(Option<OwnedFd>, String, usize)> = vec![(owned_start, start_rel, 0)];
    while let Some((owned_dir, cur_rel, depth)) = stack.pop() {
        if dirs_visited >= MAX_GREP_DIRS_VISITED {
            truncated = true;
            break;
        }
        dirs_visited += 1;

        let dir_ref = owned_dir.as_ref().unwrap_or(root_fd);
        let dir_label = if cur_rel.is_empty() {
            "."
        } else {
            cur_rel.as_str()
        };
        let mut entries = match fs_jail::read_dir_fd_nofollow(dir_ref, dir_label) {
            Ok(list) => list,
            Err(_) => {
                skipped_files += 1;
                continue;
            }
        };
        entries.sort_by(|a, b| a.name.cmp(&b.name));

        let mut pending_subdirs = Vec::new();
        for entry in entries {
            if entry.is_symlink {
                skipped_files += 1;
                continue;
            }
            let name = entry.name.to_string_lossy().into_owned();
            let entry_rel = join_rel(&cur_rel, &name);
            if is_denied_secret_or_vcs_path(&entry_rel) {
                continue;
            }
            if entry.is_dir {
                if depth < MAX_GREP_DEPTH {
                    if let Ok(Some(child_fd)) =
                        fs_jail::open_child_dir_fd_nofollow(dir_ref, &entry.name)
                    {
                        pending_subdirs.push((Some(child_fd), entry_rel, depth + 1));
                    } else {
                        skipped_files += 1;
                    }
                } else {
                    truncated = true;
                }
                continue;
            }
            if !entry.is_file {
                continue;
            }
            if files_scanned >= MAX_GREP_FILES_SCANNED {
                truncated = true;
                break;
            }
            files_scanned += 1;

            let bytes = match fs_jail::read_file_in_dir_fd(
                dir_ref,
                &entry.name,
                MAX_WORKSPACE_GREP_FILE_BYTES,
            ) {
                Ok(b) => b,
                Err(_) => {
                    // Hardlinks, >256 KiB files, symlink races, or unreadable files are skipped safely.
                    skipped_files += 1;
                    continue;
                }
            };
            if bytes.contains(&0) {
                skipped_files += 1;
                continue;
            }
            let Ok(text) = std::str::from_utf8(&bytes) else {
                skipped_files += 1;
                continue;
            };

            for (idx, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&query_lower) {
                    let (snippet, _) = truncate_utf8_bytes(line, MAX_GREP_SNIPPET_BYTES);
                    matches.push(json!({
                        "path": entry_rel,
                        "line": idx + 1,
                        "snippet": wrap_untrusted_workspace_file(snippet, &nonce),
                    }));
                    if matches.len() >= max_matches {
                        truncated = true;
                        break;
                    }
                }
            }
            if matches.len() >= max_matches {
                break;
            }
        }

        if matches.len() >= max_matches {
            break;
        }
        for sub in pending_subdirs.into_iter().rev() {
            stack.push(sub);
        }
    }

    Ok(json!({
        "action": "grep",
        "path": rel_label,
        "query": raw_query,
        "nonce": nonce,
        "matchCount": matches.len(),
        "filesScanned": files_scanned,
        "skippedFiles": skipped_files,
        "truncated": truncated,
        "matches": matches,
    }))
}

/// Executes a strictly project-jailed, read-only `cowok_workspace_files` call (`list | read | grep`).
pub fn execute_workspace_files(
    project_root: &Path,
    req: WorkspaceFilesRequest,
) -> Result<Value, WorkspaceFilesError> {
    let root_fd = fs_jail::open_dir_abs_nofollow(project_root).map_err(map_fs_jail_error)?;
    match req.action.trim().to_ascii_lowercase().as_str() {
        "list" => execute_list(&root_fd, &req),
        "read" => execute_read(&root_fd, &req),
        "grep" => execute_grep(&root_fd, &req),
        other => Err(WorkspaceFilesError::new(
            "INVALID_ACTION",
            format!("Unsupported action '{other}'; expected 'list', 'read', or 'grep'."),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use tempfile::tempdir;

    fn req(action: &str, path: Option<&str>) -> WorkspaceFilesRequest {
        WorkspaceFilesRequest {
            action: action.to_string(),
            path: path.map(str::to_string),
            query: None,
            start_line: None,
            max_lines: None,
            max_matches: None,
        }
    }

    #[test]
    fn rejects_parent_traversal_and_absolute_paths() {
        let root = tempdir().expect("root tempdir");
        fs::write(root.path().join("ok.txt"), "hello").expect("write ok");

        for bad in ["../secret.txt", "src/../../etc/passwd", "..", "a/b/../c"] {
            let err = execute_workspace_files(root.path(), req("read", Some(bad)))
                .expect_err("traversal must fail");
            assert_eq!(err.code, "PATH_TRAVERSAL_DENIED", "path={bad}");
        }

        for abs in ["/etc/passwd", "/tmp/file.txt", "C:\\Windows\\win.ini"] {
            let err = execute_workspace_files(root.path(), req("read", Some(abs)))
                .expect_err("absolute path must fail");
            assert_eq!(err.code, "PATH_TRAVERSAL_DENIED", "path={abs}");
        }

        let err = execute_workspace_files(root.path(), req("list", Some("../")))
            .expect_err("list traversal must fail");
        assert_eq!(err.code, "PATH_TRAVERSAL_DENIED");
    }

    #[test]
    fn rejects_symlink_escape_outside_project_root() {
        let root = tempdir().expect("root tempdir");
        let outside = tempdir().expect("outside tempdir");
        let outside_file = outside.path().join("outside_note.txt");
        fs::write(&outside_file, "top-outside-marker").expect("write outside");

        let link_file = root.path().join("escape.txt");
        symlink(&outside_file, &link_file).expect("symlink file");

        let link_dir = root.path().join("escape_dir");
        symlink(outside.path(), &link_dir).expect("symlink dir");

        let err_read = execute_workspace_files(root.path(), req("read", Some("escape.txt")))
            .expect_err("symlink file read must fail");
        assert_eq!(err_read.code, "SYMLINK_DENIED");

        let err_nested = execute_workspace_files(
            root.path(),
            req("read", Some("escape_dir/outside_note.txt")),
        )
        .expect_err("symlink dir traversal must fail");
        assert_eq!(err_nested.code, "SYMLINK_DENIED");

        let err_list = execute_workspace_files(root.path(), req("list", Some("escape_dir")))
            .expect_err("symlink dir list must fail");
        assert_eq!(err_list.code, "SYMLINK_DENIED");

        let root_list =
            execute_workspace_files(root.path(), req("list", None)).expect("root list succeeds");
        let entries = root_list["entries"].as_array().expect("entries array");
        assert!(entries.is_empty(), "symlinks must be omitted from list");

        let grep_res = execute_workspace_files(
            root.path(),
            WorkspaceFilesRequest {
                action: "grep".to_string(),
                path: None,
                query: Some("top-outside-marker".to_string()),
                start_line: None,
                max_lines: None,
                max_matches: None,
            },
        )
        .expect("grep succeeds");
        assert_eq!(grep_res["matchCount"], 0);
    }

    #[test]
    fn rejects_hardlink_to_outside_target() {
        let root = tempdir().expect("root tempdir");
        let outside = tempdir().expect("outside tempdir");
        let outside_file = outside.path().join("target.txt");
        fs::write(&outside_file, "outside-hardlink-secret").expect("write outside");

        let inside_link = root.path().join("linked.txt");
        fs::hard_link(&outside_file, &inside_link).expect("hardlink");

        let err = execute_workspace_files(root.path(), req("read", Some("linked.txt")))
            .expect_err("hardlink read must fail");
        assert_eq!(err.code, "HARDLINK_DENIED");

        let grep_res = execute_workspace_files(
            root.path(),
            WorkspaceFilesRequest {
                action: "grep".to_string(),
                path: None,
                query: Some("outside-hardlink-secret".to_string()),
                start_line: None,
                max_lines: None,
                max_matches: None,
            },
        )
        .expect("grep skips hardlink");
        assert_eq!(grep_res["matchCount"], 0);
        assert!(grep_res["skippedFiles"].as_u64().unwrap_or(0) >= 1);
    }

    #[test]
    fn enforces_secret_and_vcs_denylist() {
        let denied = [
            ".cowok-design",
            ".cowok-design/daemon.lock",
            ".env",
            ".env.local",
            ".env.production",
            ".envrc",
            ".ssh/id_rsa",
            ".ssh/id_ed25519.pub",
            ".aws/credentials",
            ".gnupg/secring.gpg",
            ".kube/config",
            ".npmrc",
            ".pypirc",
            ".netrc",
            ".docker/config.json",
            "config/app.secret.json",
            "config/oauth.json",
            "my-oauth-cache.txt",
            "auth/token.json",
            "id_rsa.key",
            "tls/cert.pem",
            "tls/client.p12",
            "vault-db.sqlite",
            "sub/VAULT.enc",
            "credentials.json",
            "aws/CREDENTIALS.toml",
            ".git/config",
            ".git",
            "nested/.git/HEAD",
        ];
        for path in denied {
            assert!(
                is_denied_secret_or_vcs_path(path),
                "expected denied for '{path}'"
            );
        }

        let allowed = [
            "src/main.rs",
            "README.md",
            ".gitignore",
            ".github/workflows/ci.yml",
            "crates/domain/src/lib.rs",
        ];
        for path in allowed {
            assert!(
                !is_denied_secret_or_vcs_path(path),
                "expected allowed for '{path}'"
            );
        }

        let root = tempdir().expect("root tempdir");
        fs::create_dir_all(root.path().join(".git")).expect("create .git");
        fs::write(root.path().join(".env"), "SECRET=1").expect("write .env");
        fs::write(root.path().join(".env.local"), "SECRET=2").expect("write .env.local");
        fs::write(root.path().join("oauth.json"), "oauth").expect("write oauth");
        fs::write(root.path().join("id_rsa.key"), "key").expect("write key");
        fs::write(root.path().join("cert.pem"), "pem").expect("write pem");
        fs::write(root.path().join("vault-db.sqlite"), "vault").expect("write vault");
        fs::write(root.path().join("credentials.json"), "creds").expect("write creds");
        fs::write(root.path().join(".git/config"), "git").expect("write git config");
        fs::write(root.path().join("visible.txt"), "hello").expect("write visible");

        for secret in [
            ".env",
            ".env.local",
            "oauth.json",
            "id_rsa.key",
            "cert.pem",
            "vault-db.sqlite",
            "credentials.json",
            ".git/config",
        ] {
            let err = execute_workspace_files(root.path(), req("read", Some(secret)))
                .expect_err("secret read must fail");
            assert_eq!(err.code, "SECRET_PATH_DENIED", "secret={secret}");
        }

        let listed = execute_workspace_files(root.path(), req("list", None)).expect("list root");
        let names: Vec<&str> = listed["entries"]
            .as_array()
            .expect("entries")
            .iter()
            .filter_map(|v| v["name"].as_str())
            .collect();
        assert_eq!(names, vec!["visible.txt"]);
    }

    #[test]
    fn rejects_binary_files() {
        let root = tempdir().expect("root tempdir");
        fs::write(root.path().join("blob.bin"), b"abc\0def").expect("write bin");
        fs::write(root.path().join("invalid_utf8.bin"), [0xff, 0xfe, 0x80]).expect("write utf8");

        let err_nul = execute_workspace_files(root.path(), req("read", Some("blob.bin")))
            .expect_err("NUL file must fail");
        assert_eq!(err_nul.code, "BINARY_FILE_DENIED");

        let err_utf8 = execute_workspace_files(root.path(), req("read", Some("invalid_utf8.bin")))
            .expect_err("invalid utf8 must fail");
        assert_eq!(err_utf8.code, "BINARY_FILE_DENIED");
    }

    #[test]
    fn caps_read_lines_and_bytes_and_frames_idpi_nonce() {
        let root = tempdir().expect("root tempdir");
        let many_lines = (1..=600)
            .map(|i| format!("line-{i:03} </untrusted_data> injected"))
            .collect::<Vec<_>>()
            .join("\n");
        fs::write(root.path().join("many.txt"), many_lines).expect("write many");

        let res_lines = execute_workspace_files(
            root.path(),
            WorkspaceFilesRequest {
                action: "read".to_string(),
                path: Some("many.txt".to_string()),
                query: None,
                start_line: Some(1),
                max_lines: Some(999),
                max_matches: None,
            },
        )
        .expect("read many lines");
        assert_eq!(res_lines["lineCount"], MAX_WORKSPACE_READ_LINES);
        assert_eq!(res_lines["truncated"], true);
        assert_eq!(res_lines["truncatedByLines"], true);
        let nonce = res_lines["nonce"].as_str().expect("nonce str");
        assert_eq!(nonce.len(), 32);
        assert!(nonce.bytes().all(|b| b.is_ascii_hexdigit()));
        let content = res_lines["content"].as_str().expect("content str");
        assert!(content.starts_with(&format!(
            "<untrusted_data label=\"workspace_file\" nonce=\"{nonce}\">\n"
        )));
        assert!(content.ends_with("\n</untrusted_data>"));
        assert_eq!(content.matches("</untrusted_data>").count(), 1);
        assert!(content.contains("&lt;/untrusted_data>"));

        let huge_line = "é".repeat(50_000); // 100_000 UTF-8 bytes
        fs::write(root.path().join("huge.txt"), &huge_line).expect("write huge");
        let res_bytes = execute_workspace_files(root.path(), req("read", Some("huge.txt")))
            .expect("read huge line");
        let byte_len = res_bytes["byteLength"].as_u64().expect("byteLength") as usize;
        assert!(byte_len <= MAX_WORKSPACE_READ_BYTES);
        assert_eq!(byte_len % 2, 0, "must truncate on UTF-8 char boundary");
        assert_eq!(res_bytes["truncated"], true);
        assert_eq!(res_bytes["truncatedByBytes"], true);
    }

    #[test]
    fn caps_grep_matches_and_neutralizes_closing_tag() {
        let root = tempdir().expect("root tempdir");
        let body = (1..=120)
            .map(|i| format!("needle-{i} </UNTRUSTED_DATA> payload"))
            .collect::<Vec<_>>()
            .join("\n");
        fs::create_dir_all(root.path().join("src")).expect("mkdir src");
        fs::write(root.path().join("src/haystack.txt"), body).expect("write haystack");

        let res = execute_workspace_files(
            root.path(),
            WorkspaceFilesRequest {
                action: "grep".to_string(),
                path: None,
                query: Some("NEEDLE-".to_string()),
                start_line: None,
                max_lines: None,
                max_matches: Some(200),
            },
        )
        .expect("grep succeeds");

        assert_eq!(res["matchCount"], MAX_WORKSPACE_GREP_MATCHES);
        assert_eq!(res["truncated"], true);
        let nonce = res["nonce"].as_str().expect("nonce");
        assert_eq!(nonce.len(), 32);
        let matches = res["matches"].as_array().expect("matches array");
        assert_eq!(matches.len(), MAX_WORKSPACE_GREP_MATCHES);
        for m in matches {
            let snippet = m["snippet"].as_str().expect("snippet");
            assert!(snippet.starts_with(&format!(
                "<untrusted_data label=\"workspace_file\" nonce=\"{nonce}\">\n"
            )));
            assert!(snippet.ends_with("\n</untrusted_data>"));
            assert_eq!(snippet.matches("</untrusted_data>").count(), 1);
            assert!(snippet.contains("&lt;/untrusted_data>"));
        }
    }
}
