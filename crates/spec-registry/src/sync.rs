use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use domain::{CanonicalSpecKey, DeliverableKind, DeliverableSpecKey, HarnessError, ProjectSpecKey};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[cfg(unix)]
use std::ffi::CString;
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
#[cfg(unix)]
use std::os::unix::io::{FromRawFd, RawFd};

const CANONICAL_ROOT_DIR: &str = ".cowok-design";
const CANONICAL_SPECS_DIR: &str = "specs";
const CANONICAL_DELIVERABLES_DIR: &str = "deliverables";
const LEGACY_ROOT_DIR: &str = "product";

/// Computes the lowercase 64-character hex SHA-256 digest of raw bytes.
pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Computes the deterministic `summary_digest` SHA-256 hex of the canonical metadata fields.
pub fn compute_summary_digest(
    spec_key: CanonicalSpecKey,
    content_sha256: &str,
    actor_id: &str,
    change_summary: &str,
    source_project_id: Option<Uuid>,
    source_revision_sha256: Option<&str>,
) -> String {
    let canonical = serde_json::json!({
        "actor": actor_id,
        "change_summary": change_summary,
        "content_sha256": content_sha256,
        "source_project_id": source_project_id.map(|id| id.to_string()),
        "source_revision_sha256": source_revision_sha256,
        "spec_key": spec_key.as_str(),
    });
    compute_sha256_hex(canonical.to_string().as_bytes())
}

fn reject_if_existing_symlink(path: &Path) -> Result<(), HarnessError> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(HarnessError::PathTraversalDenied {
                path: path.display().to_string(),
            });
        }
    }
    Ok(())
}

/// Validates that legacy `<canonical_root>/product/specs/<name>` paths (if present) are never symlinks.
fn reject_legacy_spec_symlinks(
    canonical_root: &Path,
    spec_key: CanonicalSpecKey,
) -> Result<(), HarnessError> {
    let legacy_parent = canonical_root.join(LEGACY_ROOT_DIR);
    reject_if_existing_symlink(&legacy_parent)?;
    let legacy_specs = legacy_parent.join(CANONICAL_SPECS_DIR);
    reject_if_existing_symlink(&legacy_specs)?;
    reject_if_existing_symlink(&legacy_specs.join(spec_key.as_str()))?;
    reject_if_existing_symlink(&legacy_specs.join(spec_key.legacy_alias()))?;
    Ok(())
}

/// Validates and resolves `<workspace_root>/.cowok-design/specs/<canonical_spec_key>` inside the workspace jail.
/// Rejects symlinks (`symlink_metadata().file_type().is_symlink()`) at workspace root, intermediate directories,
/// legacy `product/specs/` paths, or target file, and enforces `canonicalize()` prefix containment.
pub fn resolve_jailed_spec_path(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
) -> Result<PathBuf, HarnessError> {
    if !workspace_root.exists() {
        return Err(HarnessError::PathTraversalDenied {
            path: workspace_root.display().to_string(),
        });
    }

    let root_meta =
        fs::symlink_metadata(workspace_root).map_err(|_| HarnessError::PathTraversalDenied {
            path: workspace_root.display().to_string(),
        })?;
    if root_meta.file_type().is_symlink() {
        return Err(HarnessError::PathTraversalDenied {
            path: workspace_root.display().to_string(),
        });
    }

    let canonical_root =
        workspace_root
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: workspace_root.display().to_string(),
            })?;

    reject_legacy_spec_symlinks(&canonical_root, spec_key)?;

    let cowok_dir = canonical_root.join(CANONICAL_ROOT_DIR);
    ensure_non_symlink_dir(&cowok_dir, &canonical_root)?;

    let specs_dir = cowok_dir.join(CANONICAL_SPECS_DIR);
    ensure_non_symlink_dir(&specs_dir, &canonical_root)?;

    let canonical_specs_dir =
        specs_dir
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: specs_dir.display().to_string(),
            })?;
    if !canonical_specs_dir.starts_with(&canonical_root) {
        return Err(HarnessError::PathTraversalDenied {
            path: canonical_specs_dir.display().to_string(),
        });
    }

    let target_path = canonical_specs_dir.join(spec_key.as_str());
    if let Ok(meta) = fs::symlink_metadata(&target_path) {
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err(HarnessError::PathTraversalDenied {
                path: target_path.display().to_string(),
            });
        }
        let canonical_target =
            target_path
                .canonicalize()
                .map_err(|_| HarnessError::PathTraversalDenied {
                    path: target_path.display().to_string(),
                })?;
        if !canonical_target.starts_with(&canonical_specs_dir) {
            return Err(HarnessError::PathTraversalDenied {
                path: canonical_target.display().to_string(),
            });
        }
    }

    Ok(target_path)
}

fn candidate_matches_expected(
    canonical_root: &Path,
    candidate_path: &Path,
    file_name: &str,
    allowed_paths: &[PathBuf],
) -> Result<(bool, bool), HarnessError> {
    if let Ok(meta) = fs::symlink_metadata(candidate_path) {
        if meta.file_type().is_symlink() {
            return Err(HarnessError::PathTraversalDenied {
                path: candidate_path.display().to_string(),
            });
        }
        let canonical_candidate =
            candidate_path
                .canonicalize()
                .map_err(|_| HarnessError::PathTraversalDenied {
                    path: candidate_path.display().to_string(),
                })?;
        if let Some(idx) = allowed_paths.iter().position(|p| *p == canonical_candidate) {
            return Ok((idx > 0, true));
        }
        return Err(HarnessError::PathTraversalDenied {
            path: candidate_path.display().to_string(),
        });
    }

    let joined = if candidate_path.is_relative() {
        canonical_root.join(candidate_path)
    } else {
        candidate_path.to_path_buf()
    };
    if let Some(idx) = allowed_paths.iter().position(|p| *p == joined) {
        return Ok((idx > 0, false));
    }
    if let Some(canon_parent) = candidate_path.parent().and_then(|p| p.canonicalize().ok()) {
        let resolved = canon_parent.join(file_name);
        if let Some(idx) = allowed_paths.iter().position(|p| *p == resolved) {
            return Ok((idx > 0, false));
        }
    }

    Err(HarnessError::PathTraversalDenied {
        path: candidate_path.display().to_string(),
    })
}

/// Validates an arbitrary candidate path (e.g. from a filesystem watcher event) against the workspace jail
/// and extracts its `CanonicalSpecKey`. Accepts both canonical `.cowok-design/specs/<canonical>` paths
/// and legacy `product/specs/<canonical|legacy_alias>` paths for non-destructive backward compatibility.
pub fn validate_candidate_spec_path(
    workspace_root: &Path,
    candidate_path: &Path,
) -> Result<(CanonicalSpecKey, PathBuf), HarnessError> {
    for comp in candidate_path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(HarnessError::PathTraversalDenied {
                path: candidate_path.display().to_string(),
            });
        }
    }

    let file_name = candidate_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| HarnessError::PathTraversalDenied {
            path: candidate_path.display().to_string(),
        })?;

    let spec_key = CanonicalSpecKey::parse(file_name)?;
    let expected_path = resolve_jailed_spec_path(workspace_root, spec_key)?;
    let canonical_root =
        workspace_root
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: workspace_root.display().to_string(),
            })?;

    let legacy_specs_dir = canonical_root
        .join(LEGACY_ROOT_DIR)
        .join(CANONICAL_SPECS_DIR);
    let allowed = vec![
        expected_path.clone(),
        legacy_specs_dir.join(spec_key.as_str()),
        legacy_specs_dir.join(spec_key.legacy_alias()),
    ];

    let (is_legacy_path, candidate_exists) =
        candidate_matches_expected(&canonical_root, candidate_path, file_name, &allowed)?;

    // When a legacy compat hardlink in `product/specs/` was physically removed before firing
    // a watcher event, propagate the deletion atomically to the canonical file so tombstone
    // reconciliation observes the physical deletion cleanly.
    if is_legacy_path && !candidate_exists {
        let _ = delete_jailed_spec_file(workspace_root, spec_key);
    }

    Ok((spec_key, expected_path))
}

fn ensure_non_symlink_dir(dir: &Path, canonical_root: &Path) -> Result<(), HarnessError> {
    if dir.exists() {
        let meta = fs::symlink_metadata(dir).map_err(|_| HarnessError::PathTraversalDenied {
            path: dir.display().to_string(),
        })?;
        if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
            return Err(HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            });
        }
        let canon = dir
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            })?;
        if !canon.starts_with(canonical_root) {
            return Err(HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            });
        }
    } else {
        fs::create_dir_all(dir).map_err(|_| HarnessError::PathTraversalDenied {
            path: dir.display().to_string(),
        })?;
    }
    Ok(())
}

/// Atomically writes `content` to a sibling `.tmp.<operation_id>` file inside `.cowok-design/specs/`,
/// flushes, calls `sync_all()`, atomically renames over `target_path`, and calls `sync_all()` on the
/// parent directory. Maintains a same-inode POSIX hardlink compat bridge in `product/specs/` when
/// permitted so pre-Story-17.3 readers observe zero drift.
/// On Unix, uses `openat` + `O_NOFOLLOW` + `renameat` step-by-step from `workspace_root` to eliminate
/// any TOCTOU symlink race between path validation and file open/rename.
pub fn atomic_write_spec_file(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
    operation_id: Uuid,
    content: &[u8],
) -> Result<PathBuf, HarnessError> {
    let target_path = resolve_jailed_spec_path(workspace_root, spec_key)?;

    #[cfg(unix)]
    {
        atomic_write_spec_file_unix_nofollow(workspace_root, spec_key, operation_id, content)?;
        Ok(target_path)
    }

    #[cfg(windows)]
    {
        atomic_write_spec_file_windows(workspace_root, spec_key, operation_id, content)?;
        Ok(target_path)
    }

    #[cfg(not(any(unix, windows)))]
    {
        let _ = (operation_id, content);
        Err(HarnessError::ValidationFailed {
            reason: format!(
                "LOCK_UNAVAILABLE: atomic spec write is unsupported on target for {} (fail-closed)",
                target_path.display()
            ),
        })
    }
}

#[cfg(windows)]
fn atomic_write_spec_file_windows(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
    operation_id: Uuid,
    content: &[u8],
) -> Result<PathBuf, HarnessError> {
    let target_path = resolve_jailed_spec_path(workspace_root, spec_key)?;
    let parent = target_path
        .parent()
        .ok_or_else(|| HarnessError::PathTraversalDenied {
            path: target_path.display().to_string(),
        })?;

    if let Ok(meta) = fs::symlink_metadata(parent) {
        use std::os::windows::fs::MetadataExt;
        if (meta.file_attributes() & 0x400) != 0 {
            return Err(HarnessError::PathTraversalDenied {
                path: parent.display().to_string(),
            });
        }
    }
    if let Ok(meta) = fs::symlink_metadata(&target_path) {
        use std::os::windows::fs::MetadataExt;
        if (meta.file_attributes() & 0x400) != 0 {
            return Err(HarnessError::PathTraversalDenied {
                path: target_path.display().to_string(),
            });
        }
    }

    let temp_name = format!(".{}.tmp.{}", spec_key.as_str(), operation_id);
    let temp_path = parent.join(&temp_name);
    {
        let mut file = File::create(&temp_path).map_err(|e| HarnessError::ValidationFailed {
            reason: format!(
                "Failed to create Windows temp file {}: {e}",
                temp_path.display()
            ),
        })?;
        file.write_all(content)
            .map_err(|e| HarnessError::ValidationFailed {
                reason: format!("Failed to write Windows temp file: {e}"),
            })?;
        file.sync_all()
            .map_err(|e| HarnessError::ValidationFailed {
                reason: format!("Failed to sync Windows temp file: {e}"),
            })?;
    }

    use std::os::windows::ffi::OsStrExt;
    let wide_src: Vec<u16> = temp_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let wide_dst: Vec<u16> = target_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x00000001;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x00000008;

    extern "system" {
        fn MoveFileExW(lpExisting: *const u16, lpNew: *const u16, dwFlags: u32) -> i32;
    }

    let success = unsafe {
        MoveFileExW(
            wide_src.as_ptr(),
            wide_dst.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };

    if success == 0 {
        let err = std::io::Error::last_os_error();
        let _ = fs::remove_file(&temp_path);
        return Err(HarnessError::ValidationFailed {
            reason: format!("MoveFileExW failed for {}: {err}", target_path.display()),
        });
    }

    if let Ok(dir_file) = File::open(parent) {
        let _ = dir_file.sync_all();
    }

    Ok(target_path)
}

#[cfg(unix)]
struct OwnedFdGuard(RawFd);

#[cfg(unix)]
impl Drop for OwnedFdGuard {
    fn drop(&mut self) {
        if self.0 >= 0 {
            unsafe {
                libc::close(self.0);
            }
        }
    }
}

#[cfg(unix)]
fn open_dir_nofollow(
    parent_fd: RawFd,
    name: &CString,
    display_path: &str,
) -> Result<OwnedFdGuard, HarnessError> {
    let fd = unsafe {
        libc::openat(
            parent_fd,
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(HarnessError::PathTraversalDenied {
            path: display_path.to_string(),
        });
    }
    Ok(OwnedFdGuard(fd))
}

#[cfg(unix)]
fn open_dir_nofollow_optional(
    parent_fd: RawFd,
    name: &CString,
    display_path: &str,
) -> Result<Option<OwnedFdGuard>, HarnessError> {
    let fd = unsafe {
        libc::openat(
            parent_fd,
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::ENOENT) {
            return Ok(None);
        }
        return Err(HarnessError::PathTraversalDenied {
            path: display_path.to_string(),
        });
    }
    Ok(Some(OwnedFdGuard(fd)))
}

#[cfg(unix)]
fn ensure_subdir_nofollow(
    parent_fd: RawFd,
    name: &CString,
    display_path: &str,
) -> Result<OwnedFdGuard, HarnessError> {
    let rc = unsafe { libc::mkdirat(parent_fd, name.as_ptr(), 0o755) };
    if rc != 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() != Some(libc::EEXIST) {
            return Err(HarnessError::PathTraversalDenied {
                path: display_path.to_string(),
            });
        }
    }
    open_dir_nofollow(parent_fd, name, display_path)
}

#[cfg(unix)]
fn open_workspace_root_nofollow(workspace_root: &Path) -> Result<OwnedFdGuard, HarnessError> {
    let root_cstr = CString::new(workspace_root.as_os_str().as_bytes()).map_err(|_| {
        HarnessError::PathTraversalDenied {
            path: workspace_root.display().to_string(),
        }
    })?;
    let root_fd = unsafe {
        libc::open(
            root_cstr.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if root_fd < 0 {
        return Err(HarnessError::PathTraversalDenied {
            path: workspace_root.display().to_string(),
        });
    }
    Ok(OwnedFdGuard(root_fd))
}

#[cfg(unix)]
fn open_canonical_specs_dir_nofollow(
    workspace_root: &Path,
) -> Result<(OwnedFdGuard, OwnedFdGuard), HarnessError> {
    let root_guard = open_workspace_root_nofollow(workspace_root)?;
    let cowok_cstr = CString::new(CANONICAL_ROOT_DIR).unwrap();
    let cowok_guard = open_dir_nofollow(
        root_guard.0,
        &cowok_cstr,
        &workspace_root
            .join(CANONICAL_ROOT_DIR)
            .display()
            .to_string(),
    )?;
    let specs_cstr = CString::new(CANONICAL_SPECS_DIR).unwrap();
    let specs_guard = open_dir_nofollow(
        cowok_guard.0,
        &specs_cstr,
        &workspace_root
            .join(CANONICAL_ROOT_DIR)
            .join(CANONICAL_SPECS_DIR)
            .display()
            .to_string(),
    )?;
    Ok((root_guard, specs_guard))
}

#[cfg(unix)]
fn atomic_hardlink_in_dir_nofollow(
    src_dir_fd: RawFd,
    src_name: &CString,
    dst_dir_fd: RawFd,
    dst_name: &CString,
    operation_id: Uuid,
    display_path: &str,
) -> Result<(), HarnessError> {
    // Reject if existing destination is a symlink
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    let stat_rc = unsafe {
        libc::fstatat(
            dst_dir_fd,
            dst_name.as_ptr(),
            &mut st,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if stat_rc == 0 && (st.st_mode & libc::S_IFMT) == libc::S_IFLNK {
        return Err(HarnessError::PathTraversalDenied {
            path: display_path.to_string(),
        });
    }

    let tmp_link_name = format!(
        ".{}.lnk.{}",
        dst_name.to_string_lossy(),
        operation_id.simple()
    );
    let tmp_link_cstr =
        CString::new(tmp_link_name.as_str()).map_err(|_| HarnessError::PathTraversalDenied {
            path: display_path.to_string(),
        })?;
    unsafe {
        libc::unlinkat(dst_dir_fd, tmp_link_cstr.as_ptr(), 0);
    }
    let link_rc = unsafe {
        libc::linkat(
            src_dir_fd,
            src_name.as_ptr(),
            dst_dir_fd,
            tmp_link_cstr.as_ptr(),
            0,
        )
    };
    if link_rc != 0 {
        return Ok(());
    }
    let ren_rc = unsafe {
        libc::renameat(
            dst_dir_fd,
            tmp_link_cstr.as_ptr(),
            dst_dir_fd,
            dst_name.as_ptr(),
        )
    };
    if ren_rc != 0 {
        unsafe {
            libc::unlinkat(dst_dir_fd, tmp_link_cstr.as_ptr(), 0);
        }
    }
    Ok(())
}

#[cfg(unix)]
fn atomic_write_spec_file_unix_nofollow(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
    operation_id: Uuid,
    content: &[u8],
) -> Result<(), HarnessError> {
    let (root_guard, specs_guard) = open_canonical_specs_dir_nofollow(workspace_root)?;

    let target_cstr =
        CString::new(spec_key.as_str()).map_err(|_| HarnessError::InvalidSpecKey {
            key: spec_key.as_str().to_string(),
        })?;

    // Ensure existing target (if any) in specs_guard is not a symlink via fstatat(AT_SYMLINK_NOFOLLOW)
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    let stat_rc = unsafe {
        libc::fstatat(
            specs_guard.0,
            target_cstr.as_ptr(),
            &mut st,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if stat_rc == 0 && (st.st_mode & libc::S_IFMT) == libc::S_IFLNK {
        return Err(HarnessError::PathTraversalDenied {
            path: workspace_root
                .join(CANONICAL_ROOT_DIR)
                .join(CANONICAL_SPECS_DIR)
                .join(spec_key.as_str())
                .display()
                .to_string(),
        });
    }

    let tmp_name = format!(".{}.tmp.{}", spec_key.as_str(), operation_id);
    let tmp_cstr = CString::new(tmp_name.as_str()).unwrap();

    let tmp_fd = unsafe {
        libc::openat(
            specs_guard.0,
            tmp_cstr.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o644,
        )
    };
    if tmp_fd < 0 {
        let err = std::io::Error::last_os_error();
        return Err(HarnessError::ValidationFailed {
            reason: format!("ATOMIC_WRITE_OPENAT_FAILED [{}]: {err}", spec_key.as_str()),
        });
    }

    let mut tmp_file = unsafe { File::from_raw_fd(tmp_fd) };
    let write_res = (|| -> Result<(), std::io::Error> {
        tmp_file.write_all(content)?;
        tmp_file.flush()?;
        tmp_file.sync_all()?;
        Ok(())
    })();
    drop(tmp_file);

    if let Err(err) = write_res {
        unsafe {
            libc::unlinkat(specs_guard.0, tmp_cstr.as_ptr(), 0);
        }
        return Err(HarnessError::ValidationFailed {
            reason: format!("ATOMIC_WRITE_FAILED [{}]: {err}", spec_key.as_str()),
        });
    }

    let rename_rc = unsafe {
        libc::renameat(
            specs_guard.0,
            tmp_cstr.as_ptr(),
            specs_guard.0,
            target_cstr.as_ptr(),
        )
    };
    if rename_rc != 0 {
        let err = std::io::Error::last_os_error();
        unsafe {
            libc::unlinkat(specs_guard.0, tmp_cstr.as_ptr(), 0);
        }
        return Err(HarnessError::ValidationFailed {
            reason: format!("ATOMIC_RENAMEAT_FAILED [{}]: {err}", spec_key.as_str()),
        });
    }

    // Zero-split-brain same-inode hardlink compat aliases in `product/specs/` so pre-Story-17.3
    // consumers and legacy tests observe the exact same inode without content divergence.
    let legacy_root_cstr = CString::new(LEGACY_ROOT_DIR).unwrap();
    if let Ok(product_guard) = ensure_subdir_nofollow(
        root_guard.0,
        &legacy_root_cstr,
        &workspace_root.join(LEGACY_ROOT_DIR).display().to_string(),
    ) {
        let legacy_specs_cstr = CString::new(CANONICAL_SPECS_DIR).unwrap();
        if let Ok(legacy_specs_guard) = ensure_subdir_nofollow(
            product_guard.0,
            &legacy_specs_cstr,
            &workspace_root
                .join(LEGACY_ROOT_DIR)
                .join(CANONICAL_SPECS_DIR)
                .display()
                .to_string(),
        ) {
            let legacy_alias_cstr = CString::new(spec_key.legacy_alias()).unwrap();
            atomic_hardlink_in_dir_nofollow(
                specs_guard.0,
                &target_cstr,
                legacy_specs_guard.0,
                &target_cstr,
                operation_id,
                &workspace_root
                    .join("product/specs")
                    .join(spec_key.as_str())
                    .display()
                    .to_string(),
            )?;
            atomic_hardlink_in_dir_nofollow(
                specs_guard.0,
                &target_cstr,
                legacy_specs_guard.0,
                &legacy_alias_cstr,
                operation_id,
                &workspace_root
                    .join("product/specs")
                    .join(spec_key.legacy_alias())
                    .display()
                    .to_string(),
            )?;
            unsafe {
                libc::fsync(legacy_specs_guard.0);
            }
        }
    }

    unsafe {
        libc::fsync(specs_guard.0);
    }

    Ok(())
}

#[cfg(unix)]
fn read_file_in_dir_nofollow(
    dir_fd: RawFd,
    file_name: &str,
    display_path: &str,
) -> Result<Option<Vec<u8>>, HarnessError> {
    let target_cstr = CString::new(file_name).map_err(|_| HarnessError::InvalidSpecKey {
        key: file_name.to_string(),
    })?;
    let fd = unsafe {
        libc::openat(
            dir_fd,
            target_cstr.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::ENOENT) {
            return Ok(None);
        }
        if err.raw_os_error() == Some(libc::ELOOP) {
            return Err(HarnessError::PathTraversalDenied {
                path: display_path.to_string(),
            });
        }
        return Err(HarnessError::ValidationFailed {
            reason: format!("JAILED_READ_FAILED [{file_name}]: {err}"),
        });
    }

    let mut file = unsafe { File::from_raw_fd(fd) };
    let meta = file
        .metadata()
        .map_err(|e| HarnessError::ValidationFailed {
            reason: format!("JAILED_STAT_FAILED [{file_name}]: {e}"),
        })?;
    if !meta.file_type().is_file() {
        return Err(HarnessError::PathTraversalDenied {
            path: display_path.to_string(),
        });
    }

    let mut buf = Vec::new();
    file.read_to_end(&mut buf)
        .map_err(|e| HarnessError::ValidationFailed {
            reason: format!("JAILED_READ_BYTES_FAILED [{file_name}]: {e}"),
        })?;
    Ok(Some(buf))
}

#[cfg(unix)]
fn legacy_dir_is_stale_compat_twin_pair(
    legacy_specs_fd: RawFd,
    spec_key: CanonicalSpecKey,
) -> bool {
    let canon_cstr = CString::new(spec_key.as_str()).unwrap();
    let alias_cstr = CString::new(spec_key.legacy_alias()).unwrap();
    let mut st_canon: libc::stat = unsafe { std::mem::zeroed() };
    let mut st_alias: libc::stat = unsafe { std::mem::zeroed() };
    let rc1 = unsafe {
        libc::fstatat(
            legacy_specs_fd,
            canon_cstr.as_ptr(),
            &mut st_canon,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    let rc2 = unsafe {
        libc::fstatat(
            legacy_specs_fd,
            alias_cstr.as_ptr(),
            &mut st_alias,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    rc1 == 0 && rc2 == 0 && st_canon.st_dev == st_alias.st_dev && st_canon.st_ino == st_alias.st_ino
}

/// Reads `<workspace_root>/.cowok-design/specs/<spec_key>` using `openat` + `O_NOFOLLOW` step-by-step
/// from `workspace_root` to prevent any TOCTOU symlink traversal during read/rehash/recovery.
/// Falls back non-destructively to pre-existing legacy `<workspace_root>/product/specs/<legacy_alias>`
/// workspaces when the canonical file has never been provisioned yet.
/// Returns `Ok(None)` if the file does not exist (`ENOENT`).
pub fn read_jailed_spec_bytes(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
) -> Result<Option<Vec<u8>>, HarnessError> {
    let _ = resolve_jailed_spec_path(workspace_root, spec_key)?;

    #[cfg(unix)]
    {
        let (root_guard, specs_guard) = open_canonical_specs_dir_nofollow(workspace_root)?;
        let canon_display = workspace_root
            .join(CANONICAL_ROOT_DIR)
            .join(CANONICAL_SPECS_DIR)
            .join(spec_key.as_str())
            .display()
            .to_string();

        if let Some(bytes) =
            read_file_in_dir_nofollow(specs_guard.0, spec_key.as_str(), &canon_display)?
        {
            return Ok(Some(bytes));
        }

        // Story 17.9 unnumbered Tier-1 / Tier-2 fallback inside `.cowok-design/specs/`
        let unnumbered_display = workspace_root
            .join(CANONICAL_ROOT_DIR)
            .join(CANONICAL_SPECS_DIR)
            .join(spec_key.unnumbered_filename())
            .display()
            .to_string();
        if let Some(bytes) = read_file_in_dir_nofollow(
            specs_guard.0,
            spec_key.unnumbered_filename(),
            &unnumbered_display,
        )? {
            return Ok(Some(bytes));
        }

        // Non-destructive read-compat fallback for pre-existing `product/specs/` workspaces.
        let legacy_root_cstr = CString::new(LEGACY_ROOT_DIR).unwrap();
        let Some(product_guard) = open_dir_nofollow_optional(
            root_guard.0,
            &legacy_root_cstr,
            &workspace_root.join(LEGACY_ROOT_DIR).display().to_string(),
        )?
        else {
            return Ok(None);
        };
        let legacy_specs_cstr = CString::new(CANONICAL_SPECS_DIR).unwrap();
        let Some(legacy_specs_guard) = open_dir_nofollow_optional(
            product_guard.0,
            &legacy_specs_cstr,
            &workspace_root.join("product/specs").display().to_string(),
        )?
        else {
            return Ok(None);
        };

        // If the legacy dir only contains our own twin compat hardlinks after the canonical
        // `.cowok-design/specs/` file was explicitly deleted, honor the deletion (`Ok(None)`).
        if legacy_dir_is_stale_compat_twin_pair(legacy_specs_guard.0, spec_key) {
            return Ok(None);
        }

        let alias_display = workspace_root
            .join("product/specs")
            .join(spec_key.legacy_alias())
            .display()
            .to_string();
        if let Some(bytes) = read_file_in_dir_nofollow(
            legacy_specs_guard.0,
            spec_key.legacy_alias(),
            &alias_display,
        )? {
            return Ok(Some(bytes));
        }

        let legacy_canon_display = workspace_root
            .join("product/specs")
            .join(spec_key.as_str())
            .display()
            .to_string();
        read_file_in_dir_nofollow(
            legacy_specs_guard.0,
            spec_key.as_str(),
            &legacy_canon_display,
        )
    }

    #[cfg(not(unix))]
    {
        Err(HarnessError::ValidationFailed {
            reason: "LOCK_UNAVAILABLE: O_NOFOLLOW jailed read is unsupported on non-Unix targets (fail-closed)".to_string(),
        })
    }
}

/// Removes a temporary sibling file `.<spec_key>.tmp.<operation_id>` inside `<workspace_root>/.cowok-design/specs/`
/// using `openat(O_DIRECTORY | O_NOFOLLOW)` + `unlinkat` to prevent any TOCTOU symlink race during cleanup.
pub fn remove_jailed_temp_file(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
    operation_id: &str,
) -> Result<(), HarnessError> {
    let _ = resolve_jailed_spec_path(workspace_root, spec_key)?;

    #[cfg(unix)]
    {
        let (root_guard, specs_guard) = open_canonical_specs_dir_nofollow(workspace_root)?;
        let tmp_name = format!(".{}.tmp.{}", spec_key.as_str(), operation_id);
        if let Ok(tmp_cstr) = CString::new(tmp_name.as_str()) {
            unsafe {
                libc::unlinkat(specs_guard.0, tmp_cstr.as_ptr(), 0);
            }
        }

        let legacy_root_cstr = CString::new(LEGACY_ROOT_DIR).unwrap();
        if let Ok(Some(product_guard)) = open_dir_nofollow_optional(
            root_guard.0,
            &legacy_root_cstr,
            &workspace_root.join(LEGACY_ROOT_DIR).display().to_string(),
        ) {
            let legacy_specs_cstr = CString::new(CANONICAL_SPECS_DIR).unwrap();
            if let Ok(Some(legacy_specs_guard)) = open_dir_nofollow_optional(
                product_guard.0,
                &legacy_specs_cstr,
                &workspace_root.join("product/specs").display().to_string(),
            ) {
                for candidate in [
                    format!(".{}.tmp.{}", spec_key.as_str(), operation_id),
                    format!(".{}.tmp.{}", spec_key.legacy_alias(), operation_id),
                ] {
                    if let Ok(cstr) = CString::new(candidate.as_str()) {
                        unsafe {
                            libc::unlinkat(legacy_specs_guard.0, cstr.as_ptr(), 0);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    #[cfg(not(unix))]
    {
        let _ = operation_id;
        Err(HarnessError::ValidationFailed {
            reason: "LOCK_UNAVAILABLE: O_NOFOLLOW temp cleanup is unsupported on non-Unix targets (fail-closed)".to_string(),
        })
    }
}

/// Atomically deletes `<workspace_root>/.cowok-design/specs/<spec_key>` (and any legacy compat
/// hardlinks in `product/specs/`) using `openat(O_DIRECTORY | O_NOFOLLOW)` + `unlinkat`.
/// Returns `Ok(true)` if removed, `Ok(false)` if already absent (`ENOENT`).
pub fn delete_jailed_spec_file(
    workspace_root: &Path,
    spec_key: CanonicalSpecKey,
) -> Result<bool, HarnessError> {
    let _target_path = resolve_jailed_spec_path(workspace_root, spec_key)?;

    #[cfg(unix)]
    {
        let (root_guard, specs_guard) = open_canonical_specs_dir_nofollow(workspace_root)?;
        let target_cstr =
            CString::new(spec_key.as_str()).map_err(|_| HarnessError::InvalidSpecKey {
                key: spec_key.as_str().to_string(),
            })?;

        let mut deleted_any = false;
        let rc = unsafe { libc::unlinkat(specs_guard.0, target_cstr.as_ptr(), 0) };
        if rc == 0 {
            deleted_any = true;
            unsafe {
                libc::fsync(specs_guard.0);
            }
        } else {
            let err = std::io::Error::last_os_error();
            if err.raw_os_error() != Some(libc::ENOENT) {
                return Err(HarnessError::ValidationFailed {
                    reason: format!("JAILED_DELETE_FAILED [{}]: {err}", spec_key.as_str()),
                });
            }
        }

        let legacy_root_cstr = CString::new(LEGACY_ROOT_DIR).unwrap();
        if let Ok(Some(product_guard)) = open_dir_nofollow_optional(
            root_guard.0,
            &legacy_root_cstr,
            &workspace_root.join(LEGACY_ROOT_DIR).display().to_string(),
        ) {
            let legacy_specs_cstr = CString::new(CANONICAL_SPECS_DIR).unwrap();
            if let Ok(Some(legacy_specs_guard)) = open_dir_nofollow_optional(
                product_guard.0,
                &legacy_specs_cstr,
                &workspace_root.join("product/specs").display().to_string(),
            ) {
                for name in [spec_key.as_str(), spec_key.legacy_alias()] {
                    if let Ok(cstr) = CString::new(name) {
                        if unsafe { libc::unlinkat(legacy_specs_guard.0, cstr.as_ptr(), 0) } == 0 {
                            deleted_any = true;
                        }
                    }
                }
                unsafe {
                    libc::fsync(legacy_specs_guard.0);
                }
            }
        }

        Ok(deleted_any)
    }

    #[cfg(not(unix))]
    {
        if !_target_path.exists() {
            return Ok(false);
        }
        let meta =
            fs::symlink_metadata(&_target_path).map_err(|e| HarnessError::ValidationFailed {
                reason: format!("JAILED_DELETE_STAT_FAILED [{}]: {e}", spec_key.as_str()),
            })?;
        if meta.file_type().is_symlink() || !meta.file_type().is_file() {
            return Err(HarnessError::PathTraversalDenied {
                path: _target_path.display().to_string(),
            });
        }
        fs::remove_file(&_target_path).map_err(|e| HarnessError::ValidationFailed {
            reason: format!("JAILED_DELETE_FAILED [{}]: {e}", spec_key.as_str()),
        })?;
        Ok(true)
    }
}

/// Validates a deliverable capsule slug (`[a-z0-9][a-z0-9_-]{0,63}`, no traversal).
pub fn validate_deliverable_slug(raw: &str) -> Result<&str, HarnessError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(HarnessError::ValidationFailed {
            reason: format!("INVALID_DELIVERABLE_SLUG: '{raw}' must be 1..=64 chars"),
        });
    }
    let bytes = trimmed.as_bytes();
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        || !bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
    {
        return Err(HarnessError::ValidationFailed {
            reason: format!("INVALID_DELIVERABLE_SLUG: '{raw}' must match ^[a-z0-9][a-z0-9_-]*$"),
        });
    }
    Ok(trimmed)
}

/// Resolves `<workspace_root>/.cowok-design/specs/<ProjectSpecKey>` inside the workspace jail.
pub fn resolve_jailed_project_spec_path(
    workspace_root: &Path,
    spec_key: ProjectSpecKey,
) -> Result<PathBuf, HarnessError> {
    let canonical_root =
        workspace_root
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: workspace_root.display().to_string(),
            })?;
    let cowok_dir = canonical_root.join(CANONICAL_ROOT_DIR);
    ensure_non_symlink_dir(&cowok_dir, &canonical_root)?;
    let specs_dir = cowok_dir.join(CANONICAL_SPECS_DIR);
    ensure_non_symlink_dir(&specs_dir, &canonical_root)?;
    let target = specs_dir.join(spec_key.as_str());
    reject_if_existing_symlink(&target)?;
    Ok(target)
}

/// Atomically writes a Tier-1 unnumbered spec file `.cowok-design/specs/<ProjectSpecKey>`.
pub fn atomic_write_project_spec_file(
    workspace_root: &Path,
    spec_key: ProjectSpecKey,
    operation_id: Uuid,
    content: &[u8],
) -> Result<PathBuf, HarnessError> {
    let target_path = resolve_jailed_project_spec_path(workspace_root, spec_key)?;
    let parent = target_path
        .parent()
        .ok_or_else(|| HarnessError::PathTraversalDenied {
            path: target_path.display().to_string(),
        })?;
    atomic_write_named_in_jailed_dir(parent, spec_key.as_str(), operation_id, content)?;
    Ok(target_path)
}

/// Reads a Tier-1 spec from `.cowok-design/specs/<ProjectSpecKey>` with fallback to legacy `01..09_*.md`.
pub fn read_jailed_project_spec_bytes(
    workspace_root: &Path,
    spec_key: ProjectSpecKey,
) -> Result<Option<Vec<u8>>, HarnessError> {
    let _ = resolve_jailed_project_spec_path(workspace_root, spec_key)?;
    #[cfg(unix)]
    {
        let (_root_guard, specs_guard) = open_canonical_specs_dir_nofollow(workspace_root)?;
        let primary_display = workspace_root
            .join(CANONICAL_ROOT_DIR)
            .join(CANONICAL_SPECS_DIR)
            .join(spec_key.as_str())
            .display()
            .to_string();
        if let Some(bytes) =
            read_file_in_dir_nofollow(specs_guard.0, spec_key.as_str(), &primary_display)?
        {
            return Ok(Some(bytes));
        }
        read_jailed_spec_bytes(workspace_root, spec_key.to_canonical())
    }
    #[cfg(not(unix))]
    {
        Err(HarnessError::ValidationFailed {
            reason: "LOCK_UNAVAILABLE: O_NOFOLLOW jailed read unsupported".to_string(),
        })
    }
}

/// Resolves `<workspace_root>/.cowok-design/deliverables/<kind.dir_segment()>/<slug>` inside the workspace jail.
pub fn resolve_jailed_deliverable_dir(
    workspace_root: &Path,
    kind: DeliverableKind,
    slug: &str,
) -> Result<PathBuf, HarnessError> {
    let valid_slug = validate_deliverable_slug(slug)?;
    let canonical_root =
        workspace_root
            .canonicalize()
            .map_err(|_| HarnessError::PathTraversalDenied {
                path: workspace_root.display().to_string(),
            })?;
    let cowok_dir = canonical_root.join(CANONICAL_ROOT_DIR);
    ensure_non_symlink_dir(&cowok_dir, &canonical_root)?;
    let deliv_root = cowok_dir.join(CANONICAL_DELIVERABLES_DIR);
    ensure_non_symlink_dir(&deliv_root, &canonical_root)?;
    let kind_dir = deliv_root.join(kind.dir_segment());
    ensure_non_symlink_dir(&kind_dir, &canonical_root)?;
    let capsule_dir = kind_dir.join(valid_slug);
    ensure_non_symlink_dir(&capsule_dir, &canonical_root)?;
    Ok(capsule_dir)
}

/// Atomically writes `<DeliverableSpecKey>.md` or `artifact.json` inside `.cowok-design/deliverables/<kind>/<slug>/`.
pub fn atomic_write_deliverable_file(
    workspace_root: &Path,
    kind: DeliverableKind,
    slug: &str,
    file_name: &str,
    operation_id: Uuid,
    content: &[u8],
) -> Result<PathBuf, HarnessError> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains('\0')
        || file_name == "."
        || file_name == ".."
    {
        return Err(HarnessError::PathTraversalDenied {
            path: file_name.to_string(),
        });
    }
    let dir = resolve_jailed_deliverable_dir(workspace_root, kind, slug)?;
    let target = dir.join(file_name);
    reject_if_existing_symlink(&target)?;
    atomic_write_named_in_jailed_dir(&dir, file_name, operation_id, content)?;
    Ok(target)
}

/// Atomically writes a Tier-2 spec document for a deliverable capsule.
pub fn atomic_write_deliverable_spec_file(
    workspace_root: &Path,
    kind: DeliverableKind,
    slug: &str,
    spec_key: DeliverableSpecKey,
    operation_id: Uuid,
    content: &[u8],
) -> Result<PathBuf, HarnessError> {
    atomic_write_deliverable_file(
        workspace_root,
        kind,
        slug,
        spec_key.as_str(),
        operation_id,
        content,
    )
}

/// Reads a file from `.cowok-design/deliverables/<kind>/<slug>/<file_name>` using `O_NOFOLLOW`.
pub fn read_jailed_deliverable_file(
    workspace_root: &Path,
    kind: DeliverableKind,
    slug: &str,
    file_name: &str,
) -> Result<Option<Vec<u8>>, HarnessError> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains('\0')
    {
        return Err(HarnessError::PathTraversalDenied {
            path: file_name.to_string(),
        });
    }
    let dir = resolve_jailed_deliverable_dir(workspace_root, kind, slug)?;
    #[cfg(unix)]
    {
        let dir_cstr = CString::new(dir.as_os_str().as_bytes()).map_err(|_| {
            HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            }
        })?;
        let dir_fd = unsafe {
            libc::open(
                dir_cstr.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if dir_fd < 0 {
            return Err(HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            });
        }
        let guard = OwnedFdGuard(dir_fd);
        let disp = dir.join(file_name).display().to_string();
        read_file_in_dir_nofollow(guard.0, file_name, &disp)
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        Err(HarnessError::ValidationFailed {
            reason: "LOCK_UNAVAILABLE: O_NOFOLLOW jailed read unsupported".to_string(),
        })
    }
}

fn atomic_write_named_in_jailed_dir(
    dir: &Path,
    file_name: &str,
    operation_id: Uuid,
    content: &[u8],
) -> Result<(), HarnessError> {
    #[cfg(unix)]
    {
        let dir_cstr = CString::new(dir.as_os_str().as_bytes()).map_err(|_| {
            HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            }
        })?;
        let dir_fd = unsafe {
            libc::open(
                dir_cstr.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if dir_fd < 0 {
            return Err(HarnessError::PathTraversalDenied {
                path: dir.display().to_string(),
            });
        }
        let dir_guard = OwnedFdGuard(dir_fd);
        let target_cstr = CString::new(file_name).map_err(|_| HarnessError::InvalidSpecKey {
            key: file_name.to_string(),
        })?;
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        let stat_rc = unsafe {
            libc::fstatat(
                dir_guard.0,
                target_cstr.as_ptr(),
                &mut st,
                libc::AT_SYMLINK_NOFOLLOW,
            )
        };
        if stat_rc == 0 && (st.st_mode & libc::S_IFMT) == libc::S_IFLNK {
            return Err(HarnessError::PathTraversalDenied {
                path: dir.join(file_name).display().to_string(),
            });
        }

        let tmp_name = format!(".{file_name}.tmp.{operation_id}");
        let tmp_cstr =
            CString::new(tmp_name.as_str()).map_err(|_| HarnessError::PathTraversalDenied {
                path: dir.join(&tmp_name).display().to_string(),
            })?;
        let tmp_fd = unsafe {
            libc::openat(
                dir_guard.0,
                tmp_cstr.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o644,
            )
        };
        if tmp_fd < 0 {
            let err = std::io::Error::last_os_error();
            return Err(HarnessError::ValidationFailed {
                reason: format!("ATOMIC_WRITE_OPENAT_FAILED [{file_name}]: {err}"),
            });
        }
        let mut tmp_file = unsafe { File::from_raw_fd(tmp_fd) };
        let write_res = (|| -> Result<(), std::io::Error> {
            tmp_file.write_all(content)?;
            tmp_file.flush()?;
            tmp_file.sync_all()?;
            Ok(())
        })();
        drop(tmp_file);
        if let Err(err) = write_res {
            unsafe {
                libc::unlinkat(dir_guard.0, tmp_cstr.as_ptr(), 0);
            }
            return Err(HarnessError::ValidationFailed {
                reason: format!("ATOMIC_WRITE_FAILED [{file_name}]: {err}"),
            });
        }
        let ren_rc = unsafe {
            libc::renameat(
                dir_guard.0,
                tmp_cstr.as_ptr(),
                dir_guard.0,
                target_cstr.as_ptr(),
            )
        };
        if ren_rc != 0 {
            let err = std::io::Error::last_os_error();
            unsafe {
                libc::unlinkat(dir_guard.0, tmp_cstr.as_ptr(), 0);
            }
            return Err(HarnessError::ValidationFailed {
                reason: format!("ATOMIC_RENAMEAT_FAILED [{file_name}]: {err}"),
            });
        }
        unsafe {
            libc::fsync(dir_guard.0);
        }
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = (dir, file_name, operation_id, content);
        Err(HarnessError::ValidationFailed {
            reason: "LOCK_UNAVAILABLE: O_NOFOLLOW atomic write unsupported".to_string(),
        })
    }
}
