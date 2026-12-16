// @story 04.6, 17.3
// @implements AC-02 (Project Inputs Vault CRUD & Folder Import inside .cowok-design/inputs/)
use std::ffi::OsStr;
use std::os::fd::OwnedFd;
use std::path::Path;
use std::time::UNIX_EPOCH;

use axum::{
    body::Bytes,
    extract::{Extension, Path as AxumPath, State},
    http::{HeaderMap, StatusCode},
    response::Response,
};
use base64::Engine as _;
use serde::{Deserialize, Serialize};

use super::brand_assets_ingest::{
    err_resp, extract_request_id, ok_resp, require_caller, require_editor_role,
    sanitize_project_input_filename, sync_uploaded_input_to_specs_and_brand_assets,
    verify_project_scope_and_tenant, write_jailed_cowok_subdir_file_nofollow,
    ProjectInputUploadResponseData, MAX_BRAND_ASSET_BYTES,
};
use super::fs_jail;
use super::DaemonAppState;
use crate::daemon_auth::VerifiedLegacyIngress;

const MAX_IMPORT_DEPTH: usize = 2;
const MAX_IMPORT_FILES: usize = 25;
const MAX_IMPORT_FOLDER_REQ_BYTES: usize = 16 * 1024;
const MAX_TEXT_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_BINARY_READ_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputFileItem {
    pub file_name: String,
    pub rel_path: String,
    pub size_bytes: u64,
    pub updated_at: i64,
    pub mime_type: String,
    pub is_text_previewable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputListResponseData {
    pub files: Vec<ProjectInputFileItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputReadResponseData {
    pub file_name: String,
    pub rel_path: String,
    pub size_bytes: usize,
    pub mime_type: String,
    pub is_text_previewable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_base64: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInputImportFolderRequest {
    pub folder_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputImportFolderResponseData {
    pub folder_name: String,
    pub imported: Vec<ProjectInputUploadResponseData>,
    pub skipped_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputDeleteResponseData {
    pub deleted: bool,
    pub file_name: String,
}

fn infer_input_mime_type(file_name: &str) -> (&'static str, bool) {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".markdown") {
        ("text/markdown", true)
    } else if lower.ends_with(".txt") || lower.ends_with(".log") {
        ("text/plain", true)
    } else if lower.ends_with(".csv") {
        ("text/csv", true)
    } else if lower.ends_with(".json") {
        ("application/json", true)
    } else if lower.ends_with(".yaml") || lower.ends_with(".yml") {
        ("application/yaml", true)
    } else if lower.ends_with(".svg") {
        ("image/svg+xml", true)
    } else if lower.ends_with(".html") || lower.ends_with(".htm") {
        ("text/html", true)
    } else if lower.ends_with(".css") {
        ("text/css", true)
    } else if lower.ends_with(".png") {
        ("image/png", false)
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        ("image/jpeg", false)
    } else if lower.ends_with(".webp") {
        ("image/webp", false)
    } else if lower.ends_with(".pdf") {
        ("application/pdf", false)
    } else if lower.ends_with(".docx") {
        (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            false,
        )
    } else {
        ("application/octet-stream", false)
    }
}

fn is_supported_import_extension(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    [
        ".md",
        ".markdown",
        ".txt",
        ".csv",
        ".json",
        ".yaml",
        ".yml",
        ".pdf",
        ".docx",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".svg",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext))
}

fn open_inputs_dir_fd_if_exists(canon_project_root: &Path) -> Option<OwnedFd> {
    let root_fd = fs_jail::open_dir_abs_nofollow(canon_project_root).ok()?;
    let cowok_fd =
        fs_jail::open_child_dir_fd_nofollow(&root_fd, OsStr::new(".cowok-design")).ok()??;
    fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("inputs")).ok()?
}

fn system_time_to_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn list_jailed_project_inputs(canon_project_root: &Path) -> Vec<ProjectInputFileItem> {
    let Some(inputs_fd) = open_inputs_dir_fd_if_exists(canon_project_root) else {
        return Vec::new();
    };
    let Ok(entries) = fs_jail::read_dir_fd_nofollow(&inputs_fd, ".cowok-design/inputs") else {
        return Vec::new();
    };
    let inputs_dir = canon_project_root.join(".cowok-design").join("inputs");
    let mut out = Vec::new();
    for entry in entries {
        if !entry.is_file || entry.is_symlink {
            continue;
        }
        let name = entry.name.to_string_lossy().into_owned();
        if sanitize_project_input_filename(&name).is_err() {
            continue;
        }
        let full_path = inputs_dir.join(&name);
        let Ok(meta) = std::fs::symlink_metadata(&full_path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        let (mime_type, is_text_previewable) = infer_input_mime_type(&name);
        out.push(ProjectInputFileItem {
            rel_path: format!(".cowok-design/inputs/{name}"),
            file_name: name,
            size_bytes: meta.len(),
            updated_at: system_time_to_ms(&meta),
            mime_type: mime_type.to_string(),
            is_text_previewable,
        });
    }
    out.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    out
}

/// `GET /api/v1/projects/:id/inputs` — Lists reference files stored in `.cowok-design/inputs/`.
pub async fn handle_list_project_inputs(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let (_tenant_id, _project_id, canon_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let files = tokio::task::spawn_blocking(move || list_jailed_project_inputs(&canon_root))
        .await
        .unwrap_or_default();
    ok_resp(
        StatusCode::OK,
        ProjectInputListResponseData { files },
        request_id,
    )
}

/// `GET /api/v1/projects/:id/inputs/:file_name` — Reads a stored reference file via `O_NOFOLLOW` jail.
pub async fn handle_read_project_input_file(
    State(state): State<DaemonAppState>,
    AxumPath((project_id_raw, raw_file_name)): AxumPath<(String, String)>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let safe_name = match sanitize_project_input_filename(&raw_file_name) {
        Ok(name) => name,
        Err(msg) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_FILENAME",
                msg,
                Some("fileName"),
                None,
                request_id,
            );
        }
    };
    let (_tenant_id, _project_id, canon_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let req_id_clone = request_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        let Some(inputs_fd) = open_inputs_dir_fd_if_exists(&canon_root) else {
            return Err(err_resp(
                StatusCode::NOT_FOUND,
                "INPUT_NOT_FOUND",
                "Project input directory does not exist",
                Some("fileName"),
                None,
                req_id_clone,
            ));
        };
        let (mime_type, is_text_previewable) = infer_input_mime_type(&safe_name);
        let limit = if is_text_previewable {
            MAX_TEXT_PREVIEW_BYTES
        } else {
            MAX_BINARY_READ_BYTES
        };
        let bytes = fs_jail::read_file_in_dir_fd(&inputs_fd, OsStr::new(&safe_name), limit)
            .map_err(|_| {
                err_resp(
                    StatusCode::NOT_FOUND,
                    "INPUT_NOT_FOUND",
                    "Unable to read project input file safely",
                    Some("fileName"),
                    None,
                    req_id_clone,
                )
            })?;
        let size_bytes = bytes.len();
        let (content_text, content_base64) = if is_text_previewable {
            match String::from_utf8(bytes) {
                Ok(text) => (Some(text), None),
                Err(err) => (
                    None,
                    Some(base64::engine::general_purpose::STANDARD.encode(err.into_bytes())),
                ),
            }
        } else {
            (
                None,
                Some(base64::engine::general_purpose::STANDARD.encode(&bytes)),
            )
        };
        Ok(ProjectInputReadResponseData {
            rel_path: format!(".cowok-design/inputs/{safe_name}"),
            file_name: safe_name,
            size_bytes,
            mime_type: mime_type.to_string(),
            is_text_previewable: content_text.is_some(),
            content_text,
            content_base64,
        })
    })
    .await;
    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::OK, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Read input worker failed",
            None,
            None,
            request_id,
        ),
    }
}

/// `DELETE /api/v1/projects/:id/inputs/:file_name` — Deletes a stored reference file safely inside `.cowok-design/inputs/`.
pub async fn handle_delete_project_input_file(
    State(state): State<DaemonAppState>,
    AxumPath((project_id_raw, raw_file_name)): AxumPath<(String, String)>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    let safe_name = match sanitize_project_input_filename(&raw_file_name) {
        Ok(name) => name,
        Err(msg) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_FILENAME",
                msg,
                Some("fileName"),
                None,
                request_id,
            );
        }
    };
    let (_tenant_id, _project_id, canon_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let req_id_clone = request_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        let Some(inputs_fd) = open_inputs_dir_fd_if_exists(&canon_root) else {
            return Err(err_resp(
                StatusCode::NOT_FOUND,
                "INPUT_NOT_FOUND",
                "Project input file not found",
                Some("fileName"),
                None,
                req_id_clone,
            ));
        };
        if !fs_jail::check_child_non_symlink_in_dir_fd(&inputs_fd, OsStr::new(&safe_name)) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "PATH_TRAVERSAL_DENIED",
                "Target input missing or symlink rejected",
                Some("fileName"),
                None,
                req_id_clone,
            ));
        }
        fs_jail::remove_rel_file_in_dir_fd(&inputs_fd, Path::new(&safe_name)).map_err(|_| {
            err_resp(
                StatusCode::FORBIDDEN,
                "PATH_TRAVERSAL_DENIED",
                "Failed deleting project input inside O_NOFOLLOW jail",
                Some("fileName"),
                None,
                req_id_clone,
            )
        })?;
        Ok(ProjectInputDeleteResponseData {
            deleted: true,
            file_name: safe_name,
        })
    })
    .await;
    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::OK, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Delete input worker failed",
            None,
            None,
            request_id,
        ),
    }
}

fn collect_importable_files_in_dir_fd(
    dir_fd: &OwnedFd,
    prefix: &str,
    depth: usize,
    out: &mut Vec<(String, Vec<u8>)>,
    skipped_count: &mut usize,
) {
    if depth > MAX_IMPORT_DEPTH || out.len() >= MAX_IMPORT_FILES {
        return;
    }
    let Ok(entries) = fs_jail::read_dir_fd_nofollow(dir_fd, "import-folder") else {
        return;
    };
    let mut sorted = entries;
    sorted.sort_by(|a, b| a.name.cmp(&b.name));
    for entry in sorted {
        let name = entry.name.to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if entry.is_symlink {
            *skipped_count += 1;
            continue;
        }
        if entry.is_dir {
            if depth < MAX_IMPORT_DEPTH {
                if let Ok(Some(child_fd)) = fs_jail::open_child_dir_fd_nofollow(dir_fd, &entry.name)
                {
                    let next_prefix = if prefix.is_empty() {
                        name
                    } else {
                        format!("{prefix}__{name}")
                    };
                    collect_importable_files_in_dir_fd(
                        &child_fd,
                        &next_prefix,
                        depth + 1,
                        out,
                        skipped_count,
                    );
                }
            }
            continue;
        }
        if !entry.is_file || !is_supported_import_extension(&name) {
            *skipped_count += 1;
            continue;
        }
        if out.len() >= MAX_IMPORT_FILES {
            *skipped_count += 1;
            continue;
        }
        let target_name = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}__{name}")
        };
        if sanitize_project_input_filename(&target_name).is_err() {
            *skipped_count += 1;
            continue;
        }
        match fs_jail::read_file_in_dir_fd(dir_fd, &entry.name, MAX_BRAND_ASSET_BYTES) {
            Ok(bytes) => out.push((target_name, bytes)),
            Err(_) => *skipped_count += 1,
        }
    }
}

fn validate_import_folder_source(
    raw_path: &str,
    request_id: &str,
) -> Result<std::path::PathBuf, Response> {
    let trimmed = raw_path.trim();
    let candidate = Path::new(trimmed);
    if trimmed.is_empty() || !candidate.is_absolute() || trimmed.contains('\0') {
        return Err(err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_FOLDER_PATH",
            "folderPath must be an absolute directory path",
            Some("folderPath"),
            None,
            request_id.to_string(),
        ));
    }
    if fs_jail::is_sensitive_or_system_path(candidate) || fs_jail::is_exact_home_dir(candidate) {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "SENSITIVE_PATH_DENIED",
            "Importing from system or sensitive folders is forbidden",
            Some("folderPath"),
            None,
            request_id.to_string(),
        ));
    }
    let meta = std::fs::symlink_metadata(candidate).map_err(|_| {
        err_resp(
            StatusCode::NOT_FOUND,
            "FOLDER_NOT_FOUND",
            "Selected folder does not exist",
            Some("folderPath"),
            None,
            request_id.to_string(),
        )
    })?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "PATH_TRAVERSAL_DENIED",
            "Symlink or non-directory folderPath rejected",
            Some("folderPath"),
            None,
            request_id.to_string(),
        ));
    }
    let canon = std::fs::canonicalize(candidate).map_err(|_| {
        err_resp(
            StatusCode::NOT_FOUND,
            "FOLDER_NOT_FOUND",
            "Unable to resolve folderPath",
            Some("folderPath"),
            None,
            request_id.to_string(),
        )
    })?;
    if fs_jail::is_sensitive_or_system_path(&canon) || fs_jail::is_exact_home_dir(&canon) {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "SENSITIVE_PATH_DENIED",
            "Canonical folderPath resolves inside a forbidden system directory",
            Some("folderPath"),
            None,
            request_id.to_string(),
        ));
    }
    Ok(canon)
}

/// `POST /api/v1/projects/:id/inputs/import-folder` — Imports supported files from a local folder into `.cowok-design/inputs/`.
pub async fn handle_import_project_input_folder(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_IMPORT_FOLDER_REQ_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Import folder request too large",
            Some("body"),
            None,
            request_id,
        );
    }
    let req: ProjectInputImportFolderRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid import-folder payload: {e}"),
                Some("body"),
                None,
                request_id,
            )
        }
    };
    let canon_source = match validate_import_folder_source(&req.folder_path, &request_id) {
        Ok(path) => path,
        Err(resp) => return resp,
    };
    let (tenant_id, project_id, canon_project_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let folder_name = canon_source
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "folder".to_string());
    let req_id_clone = request_id.clone();
    let state_clone = state.clone();
    let res = tokio::task::spawn_blocking(move || {
        let dir_fd = fs_jail::open_dir_abs_nofollow(&canon_source).map_err(|e| {
            err_resp(
                StatusCode::FORBIDDEN,
                "PATH_TRAVERSAL_DENIED",
                &format!("Failed opening folder safely: {e}"),
                Some("folderPath"),
                None,
                req_id_clone.clone(),
            )
        })?;
        let mut collected = Vec::new();
        let mut skipped_count = 0usize;
        collect_importable_files_in_dir_fd(&dir_fd, "", 0, &mut collected, &mut skipped_count);
        let mut imported = Vec::with_capacity(collected.len());
        for (file_name, bytes) in collected {
            let Ok(rel_path) = write_jailed_cowok_subdir_file_nofollow(
                &canon_project_root,
                "inputs",
                &file_name,
                &bytes,
            ) else {
                skipped_count += 1;
                continue;
            };
            let (synced_spec_keys, synced_asset_slots) =
                sync_uploaded_input_to_specs_and_brand_assets(
                    &state_clone,
                    &canon_project_root,
                    &tenant_id,
                    &project_id,
                    &file_name,
                    &bytes,
                );
            use sha2::Digest as _;
            imported.push(ProjectInputUploadResponseData {
                file_name,
                rel_path,
                size_bytes: bytes.len(),
                sha256: format!("{:x}", sha2::Sha256::digest(&bytes)),
                synced_spec_keys,
                synced_asset_slots,
            });
        }
        Ok(ProjectInputImportFolderResponseData {
            folder_name,
            imported,
            skipped_count,
        })
    })
    .await;
    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::OK, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Folder import worker failed",
            None,
            None,
            request_id,
        ),
    }
}
