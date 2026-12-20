// @story 12.2
// @implements AC-01, AC-04 (Tauri v2 Desktop Sidecar Lifecycle, Rust-Main-Mediated Folder Picker & Drag-and-Drop HMAC Capability Preload Bridge, Compile-Time Pinned Ed25519 Updater Gate)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use harness_daemon::routes::distribution_ops_crypto::{
    decode_verifying_key_base64, SignedManifestEnvelope,
};
use harness_daemon::tauri_trust::{
    verify_sidecar_and_updater_integrity, CapabilityScope, CapabilityVerifyOptions,
    HmacCapabilityToken, SidecarIntegrityManifest, UpdaterSignatureReceipt, VerifyingKey,
    WorkspaceCapabilityRegistry,
};
use serde::{Deserialize, Serialize};
use tauri::{DragDropEvent, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const PLACEHOLDER_UPDATER_PUBKEY: &str = "__COWOK_RELEASE_ED25519_PUBKEY_INJECTED_AT_BUILD__";
const PINNED_UPDATER_PUBKEY_B64: Option<&str> = option_env!("COWOK_RELEASE_ED25519_PUBKEY_B64");
const MAX_DROPPED_CAPABILITY_HISTORY: usize = 128;
const DROPPED_CAPABILITIES_EVENT: &str = "cowok://dropped-capabilities";
const SIDECAR_READY_EVENT: &str = "cowok://sidecar-ready";

fn load_pinned_updater_verifying_key() -> Option<VerifyingKey> {
    let raw = PINNED_UPDATER_PUBKEY_B64?.trim();
    if raw.is_empty() || raw == PLACEHOLDER_UPDATER_PUBKEY || raw.contains("PRIVATE KEY") {
        return None;
    }
    decode_verifying_key_base64(raw).ok()
}

/// Desktop runtime state owned strictly by the Rust main process.
/// Raw host filesystem paths reside exclusively inside `capability_registry` and
/// are never serialized across IPC to the untrusted WebView.
/// The trusted Ed25519 updater verifying key is compile-time pinned and never
/// accepted from WebView IPC.
pub struct DesktopHostState {
    pub capability_registry: Arc<WorkspaceCapabilityRegistry>,
    pub sidecar_loopback_url: Mutex<Option<String>>,
    pub sidecar_daemon_nonce: Mutex<Option<String>>,
    pub sidecar_human_session_token: Mutex<Option<String>>,
    pub sidecar_child: Mutex<Option<CommandChild>>,
    pub last_applied_updater_seq: Mutex<i64>,
    pub dropped_capabilities: Mutex<Vec<HmacCapabilityToken>>,
    pub pinned_updater_verifying_key: Option<VerifyingKey>,
}

impl Default for DesktopHostState {
    fn default() -> Self {
        Self {
            capability_registry: Arc::new(WorkspaceCapabilityRegistry::new()),
            sidecar_loopback_url: Mutex::new(None),
            sidecar_daemon_nonce: Mutex::new(None),
            sidecar_human_session_token: Mutex::new(None),
            sidecar_child: Mutex::new(None),
            last_applied_updater_seq: Mutex::new(0),
            dropped_capabilities: Mutex::new(Vec::new()),
            pinned_updater_verifying_key: load_pinned_updater_verifying_key(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarReadyPayload {
    sidecar_url: String,
    sidecar_daemon_nonce: Option<String>,
    sidecar_human_session_token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SidecarStartupInfo {
    pub url: String,
    pub port: u16,
    pub lock_path: Option<PathBuf>,
    pub workspace_root: Option<PathBuf>,
}

/// Validates and extracts strict `http://127.0.0.1:<port>` loopback info plus optional
/// `lockPath` and `workspaceRoot` from pretty-printed or single-line JSON emitted by
/// `cowok-design up --port 0 --no-open --json`. Non-loopback or malformed URLs are rejected.
pub(crate) fn parse_sidecar_startup_info(raw: &str) -> Option<SidecarStartupInfo> {
    let mut scan_from = 0usize;
    while let Some(rel_start) = raw[scan_from..].find('{') {
        let start = scan_from + rel_start;
        let stream =
            serde_json::Deserializer::from_str(&raw[start..]).into_iter::<serde_json::Value>();
        for item in stream {
            let Ok(parsed) = item else {
                break;
            };
            if let Some(raw_url) = parsed
                .pointer("/data/url")
                .or_else(|| parsed.get("url"))
                .and_then(|v| v.as_str())
            {
                let trimmed = raw_url.trim().trim_end_matches('/');
                if let Some(rest) = trimmed.strip_prefix("http://127.0.0.1:") {
                    if let Ok(port) = rest.parse::<u16>() {
                        if port > 0 {
                            let lock_path = parsed
                                .pointer("/data/lockPath")
                                .or_else(|| parsed.get("lockPath"))
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(PathBuf::from);
                            let workspace_root = parsed
                                .pointer("/data/workspaceRoot")
                                .or_else(|| parsed.get("workspaceRoot"))
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(PathBuf::from);
                            return Some(SidecarStartupInfo {
                                url: format!("http://127.0.0.1:{port}"),
                                port,
                                lock_path,
                                workspace_root,
                            });
                        }
                    }
                }
            }
        }
        scan_from = start + 1;
    }
    None
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn parse_sidecar_startup_url(raw: &str) -> Option<String> {
    parse_sidecar_startup_info(raw).map(|info| info.url)
}

/// Reads the per-process ephemeral `daemon_nonce` from a non-symlink `daemon.lock` file
/// strictly inside Rust main so the desktop WebView can exchange an editor local session.
pub(crate) fn read_daemon_nonce_from_lock(path: &Path) -> Option<String> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return None;
    }
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&raw).ok()?;
    parsed
        .get("daemon_nonce")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Exchanges the out-of-workspace `0o600` interactive workbench secret strictly over
/// `127.0.0.1:<port>` inside Rust main for a short-lived `HumanWorkbenchSession` token.
/// The raw secret never leaves Rust main.
pub(crate) fn mint_desktop_human_session_token(
    port: u16,
    workbench_secret: &str,
) -> Option<String> {
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
    use std::time::Duration;

    if port == 0 || workbench_secret.trim().is_empty() {
        return None;
    }
    let addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
    let body = r#"{"role":"editor"}"#;
    let req = format!(
        "POST /api/v1/auth/workbench-session HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-Cowok-Workbench-Secret: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        workbench_secret.trim(),
        body.len(),
    );
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    stream.write_all(req.as_bytes()).ok()?;
    let mut raw_resp = String::new();
    stream.read_to_string(&mut raw_resp).ok()?;
    let (head, resp_body) = raw_resp.split_once("\r\n\r\n")?;
    let status_line = head.lines().next()?;
    if !status_line.contains(" 200 ") {
        return None;
    }
    let json_slice = match (resp_body.find('{'), resp_body.rfind('}')) {
        (Some(s), Some(e)) if e >= s => &resp_body[s..=e],
        _ => resp_body.trim(),
    };
    let parsed: serde_json::Value = serde_json::from_str(json_slice).ok()?;
    parsed
        .get("sessionToken")
        .or_else(|| parsed.get("session_token"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopBootStatus {
    pub channel: &'static str,
    pub sidecar_url: Option<String>,
    pub sidecar_daemon_nonce: Option<String>,
    pub sidecar_human_session_token: Option<String>,
    pub drag_drop_enabled: bool,
    pub support_drawer_enabled: bool,
    pub updater_verification: &'static str,
    pub updater_pubkey_pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportDrawerDesktopPayload {
    pub channel: &'static str,
    pub app_version: &'static str,
    pub workspace_handle_id: Option<String>,
    pub workspace_label: Option<String>,
    pub pii_scrubbed: bool,
}

/// Opens the native OS folder picker strictly inside Rust main without blocking the
/// WebView or AppKit run loop and mints a least-privilege `WorkspaceRead` capability token.
/// WebView NEVER supplies a raw host path or chooses an elevated scope; only the opaque
/// `HmacCapabilityToken` crosses IPC.
#[tauri::command]
async fn pick_workspace_capability(
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopHostState>,
) -> Result<Option<HmacCapabilityToken>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.try_send(picked);
    });
    let Some(picked_folder) = rx.recv().await.flatten() else {
        return Ok(None);
    };
    let selected_path = picked_folder
        .into_path()
        .map_err(|_| "UNSUPPORTED_FOLDER_SELECTION".to_string())?;
    let now_unix = Utc::now().timestamp();
    let token = state
        .capability_registry
        .issue_capability(
            &selected_path,
            CapabilityScope::WorkspaceRead,
            None,
            now_unix,
        )
        .map_err(|err| err.webview_safe_message())?;
    Ok(Some(token))
}

/// Returns active opaque `HmacCapabilityToken` handles minted by Rust-main OS drag-and-drop
/// window events (zero raw filesystem paths ever cross IPC).
#[tauri::command]
fn list_dropped_capabilities(
    state: tauri::State<'_, DesktopHostState>,
) -> Result<Vec<HmacCapabilityToken>, String> {
    let now_unix = Utc::now().timestamp();
    let mut guard = state
        .dropped_capabilities
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?;
    guard.retain(|tok| tok.expires_at > now_unix);
    Ok(guard.clone())
}

/// Verifies an opaque capability token and returns a Zero-PII payload for the In-App Support Drawer.
#[tauri::command]
fn open_support_drawer_payload(
    state: tauri::State<'_, DesktopHostState>,
    capability_token: Option<HmacCapabilityToken>,
) -> Result<SupportDrawerDesktopPayload, String> {
    let (handle_id, label) = if let Some(token) = capability_token {
        let now_unix = Utc::now().timestamp();
        let _resolved: PathBuf = state
            .capability_registry
            .verify_and_resolve(
                &token,
                &CapabilityVerifyOptions {
                    required_scope: CapabilityScope::SupportDiagnostics,
                    single_use: false,
                    now_unix,
                },
            )
            .map_err(|err| err.webview_safe_message())?;
        (Some(token.handle_id), Some(token.display_label))
    } else {
        (None, None)
    };

    Ok(SupportDrawerDesktopPayload {
        channel: "desktop",
        app_version: env!("CARGO_PKG_VERSION"),
        workspace_handle_id: handle_id,
        workspace_label: label,
        pii_scrubbed: true,
    })
}

/// Revokes an active WebView capability handle immediately inside Rust main.
#[tauri::command]
fn revoke_workspace_capability(
    state: tauri::State<'_, DesktopHostState>,
    handle_id: String,
) -> bool {
    if let Ok(mut guard) = state.dropped_capabilities.lock() {
        guard.retain(|tok| tok.handle_id != handle_id);
    }
    state.capability_registry.revoke_handle(&handle_id)
}

/// Verifies a signed Ed25519 + SHA-256 sidecar or auto-updater manifest strictly inside Rust main
/// using the compile-time pinned Ed25519 verifying key (fail-closed if unset or placeholder).
#[tauri::command]
fn verify_updater_manifest(
    state: tauri::State<'_, DesktopHostState>,
    envelope: SignedManifestEnvelope<SidecarIntegrityManifest>,
    artifact_root_token: HmacCapabilityToken,
) -> Result<Vec<UpdaterSignatureReceipt>, String> {
    let verifying_key = state
        .pinned_updater_verifying_key
        .as_ref()
        .ok_or_else(|| "UPDATER_PUBKEY_NOT_PINNED".to_string())?;
    let now_unix = Utc::now().timestamp();
    let artifact_root = state
        .capability_registry
        .verify_and_resolve(
            &artifact_root_token,
            &CapabilityVerifyOptions {
                required_scope: CapabilityScope::ApplyUpdate,
                single_use: true,
                now_unix,
            },
        )
        .map_err(|err| err.webview_safe_message())?;

    let mut seq_guard = state
        .last_applied_updater_seq
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?;
    let receipts = verify_sidecar_and_updater_integrity(
        &envelope,
        verifying_key,
        &artifact_root,
        *seq_guard,
        now_unix,
    )
    .map_err(|err| err.webview_safe_message())?;
    *seq_guard = envelope.manifest_seq;
    Ok(receipts)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct NativeFolderPickResult {
    cancelled: bool,
    path: Option<String>,
    is_git_repo: bool,
}

fn resolve_initial_picker_dir(raw: Option<&str>) -> Option<PathBuf> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let expanded = if trimmed == "~" {
        PathBuf::from(std::env::var_os("HOME")?)
    } else if let Some(rest) = trimmed.strip_prefix("~/") {
        PathBuf::from(std::env::var_os("HOME")?).join(rest)
    } else {
        PathBuf::from(trimmed)
    };
    expanded.is_dir().then_some(expanded)
}

#[tauri::command]
async fn pick_project_folder_native(
    app: tauri::AppHandle,
    initial_path: Option<String>,
    prompt: Option<String>,
) -> Result<NativeFolderPickResult, String> {
    let mut builder = app.dialog().file();
    if let Some(title) = prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        builder = builder.set_title(title);
    }
    if let Some(dir) = resolve_initial_picker_dir(initial_path.as_deref()) {
        builder = builder.set_directory(dir);
    }
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    builder.pick_folder(move |picked| {
        let _ = tx.try_send(picked);
    });
    let Some(picked_folder) = rx.recv().await.flatten() else {
        return Ok(NativeFolderPickResult {
            cancelled: true,
            path: None,
            is_git_repo: false,
        });
    };
    let selected_path = picked_folder
        .into_path()
        .map_err(|_| "UNSUPPORTED_FOLDER_SELECTION".to_string())?;
    let is_git_repo = selected_path.join(".git").exists();
    Ok(NativeFolderPickResult {
        cancelled: false,
        path: Some(selected_path.display().to_string()),
        is_git_repo,
    })
}

pub(crate) fn validate_safe_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("INVALID_EXTERNAL_URL".to_string());
    }
    if trimmed.chars().any(char::is_whitespace) || trimmed.chars().any(char::is_control) {
        return Err("INVALID_EXTERNAL_URL".to_string());
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://127.0.0.1:") {
        return Ok(trimmed.to_string());
    }
    Err("UNSAFE_EXTERNAL_URL_SCHEME".to_string())
}

#[tauri::command]
fn set_ui_zoom(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    let clamped = if scale.is_finite() {
        scale.clamp(0.85, 1.35)
    } else {
        1.0
    };
    window.set_zoom(clamped).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let safe_url = validate_safe_external_url(&url)?;
    open::that_detached(&safe_url).map_err(|err| format!("OPEN_EXTERNAL_URL_FAILED: {err}"))
}

#[tauri::command]
fn get_desktop_boot_status(
    state: tauri::State<'_, DesktopHostState>,
) -> Result<DesktopBootStatus, String> {
    let sidecar_url = state
        .sidecar_loopback_url
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?
        .clone();
    let sidecar_daemon_nonce = state
        .sidecar_daemon_nonce
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?
        .clone();
    let sidecar_human_session_token = state
        .sidecar_human_session_token
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?
        .clone();
    Ok(DesktopBootStatus {
        channel: "desktop",
        sidecar_url,
        sidecar_daemon_nonce,
        sidecar_human_session_token,
        drag_drop_enabled: true,
        support_drawer_enabled: true,
        updater_verification: "ed25519+sha256+o_nofollow+nlink1",
        updater_pubkey_pinned: state.pinned_updater_verifying_key.is_some(),
    })
}

fn handle_os_drag_drop_paths(window: &tauri::Window, paths: &[PathBuf]) {
    let state = window.state::<DesktopHostState>();
    let now_unix = Utc::now().timestamp();
    let mut minted = Vec::with_capacity(paths.len());
    for path in paths {
        if let Ok(token) = state.capability_registry.issue_capability(
            path,
            CapabilityScope::AssetImport,
            None,
            now_unix,
        ) {
            minted.push(token);
        }
    }
    if minted.is_empty() {
        return;
    }
    if let Ok(mut guard) = state.dropped_capabilities.lock() {
        guard.retain(|tok| tok.expires_at > now_unix);
        guard.extend(minted.iter().cloned());
        if guard.len() > MAX_DROPPED_CAPABILITY_HISTORY {
            let excess = guard.len() - MAX_DROPPED_CAPABILITY_HISTORY;
            guard.drain(0..excess);
        }
    }
    let _ = window.emit(DROPPED_CAPABILITIES_EVENT, &minted);
}

fn resolve_default_desktop_workspace(app: &tauri::App) -> Option<PathBuf> {
    if let Some(env_ws) = std::env::var_os("UXUI_OS_WORKSPACE_ROOT").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(env_ws));
    }
    if let Ok(data_dir) = app.path().data_dir() {
        let candidate = data_dir.join("cowok-design");
        if std::fs::create_dir_all(&candidate).is_ok() {
            return Some(candidate);
        }
    }
    std::env::var_os("HOME").map(|h| {
        let base = if cfg!(target_os = "macos") {
            PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join("cowok-design")
        } else {
            PathBuf::from(h)
                .join(".local")
                .join("share")
                .join("cowok-design")
        };
        let _ = std::fs::create_dir_all(&base);
        base
    })
}

fn spawn_sidecar_daemon(app: &tauri::App) {
    let Ok(cmd) = app.shell().sidecar("cowok-design") else {
        eprintln!(
            "[cowok-desktop] cowok-design sidecar binary missing from bundle; skipping spawn"
        );
        return;
    };
    let mut sidecar_args: Vec<String> = vec![
        "up".to_string(),
        "--port".to_string(),
        "0".to_string(),
        "--no-open".to_string(),
        "--json".to_string(),
    ];
    if let Some(ws) = resolve_default_desktop_workspace(app) {
        if let Some(ws_str) = ws.to_str() {
            sidecar_args.push("--workspace".to_string());
            sidecar_args.push(ws_str.to_string());
        }
    }
    let Ok((mut rx, child)) = cmd.args(sidecar_args).spawn() else {
        eprintln!("[cowok-desktop] failed to spawn cowok-design sidecar");
        return;
    };

    let state = app.state::<DesktopHostState>();
    if let Ok(mut guard) = state.sidecar_child.lock() {
        *guard = Some(child);
    }

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let mut stdout_buf = String::new();
        let mut resolved = false;
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    if resolved {
                        continue;
                    }
                    stdout_buf.push_str(&String::from_utf8_lossy(&bytes));
                    if stdout_buf.len() > 64 * 1024 {
                        let drain_to = stdout_buf.len() - 32 * 1024;
                        stdout_buf.drain(..drain_to);
                    }
                    if let Some(info) = parse_sidecar_startup_info(&stdout_buf) {
                        resolved = true;
                        stdout_buf.clear();
                        let nonce = info
                            .lock_path
                            .as_deref()
                            .and_then(read_daemon_nonce_from_lock);
                        let human_session_token = info.workspace_root.as_deref().and_then(|ws| {
                            let secret = harness_daemon::vault::VaultStore::from_workspace_root(ws)
                                .load_or_init_workbench_human_secret()
                                .ok()?;
                            for attempt in 0..5 {
                                if let Some(tok) =
                                    mint_desktop_human_session_token(info.port, secret.as_str())
                                {
                                    return Some(tok);
                                }
                                if attempt < 4 {
                                    std::thread::sleep(std::time::Duration::from_millis(120));
                                }
                            }
                            None
                        });
                        let st = handle.state::<DesktopHostState>();
                        if let Ok(mut url_guard) = st.sidecar_loopback_url.lock() {
                            *url_guard = Some(info.url.clone());
                        }
                        if let Ok(mut nonce_guard) = st.sidecar_daemon_nonce.lock() {
                            *nonce_guard = nonce.clone();
                        }
                        if let Ok(mut human_guard) = st.sidecar_human_session_token.lock() {
                            *human_guard = human_session_token.clone();
                        }
                        let _ = handle.emit(
                            SIDECAR_READY_EVENT,
                            SidecarReadyPayload {
                                sidecar_url: info.url,
                                sidecar_daemon_nonce: nonce,
                                sidecar_human_session_token: human_session_token,
                            },
                        );
                    }
                }
                CommandEvent::Terminated(_) => break,
                _ => {}
            }
        }
    });
}

fn terminate_sidecar_daemon(app_handle: &tauri::AppHandle) {
    let state = app_handle.state::<DesktopHostState>();
    let child_opt = state
        .sidecar_child
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    if let Some(child) = child_opt {
        let _ = child.kill();
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(DesktopHostState::default())
        .setup(|app| {
            spawn_sidecar_daemon(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                handle_os_drag_drop_paths(window, paths);
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_boot_status,
            set_ui_zoom,
            pick_workspace_capability,
            pick_project_folder_native,
            open_external_url,
            list_dropped_capabilities,
            open_support_drawer_payload,
            revoke_workspace_capability,
            verify_updater_manifest,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Cowok Design Tauri v2 desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            terminate_sidecar_daemon(app_handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        mint_desktop_human_session_token, parse_sidecar_startup_info, parse_sidecar_startup_url,
        read_daemon_nonce_from_lock, validate_safe_external_url,
    };

    #[test]
    fn validates_external_url_scheme_strictly() {
        assert_eq!(
            validate_safe_external_url(" https://aistudio.google.com/app/apikey ").unwrap(),
            "https://aistudio.google.com/app/apikey"
        );
        assert!(validate_safe_external_url("javascript:alert(1)").is_err());
        assert!(validate_safe_external_url("file:///etc/passwd").is_err());
        assert!(validate_safe_external_url("https://example.com/a b").is_err());
    }

    #[test]
    fn accepts_strict_loopback_sidecar_startup_json() {
        let single_line = r#"{"ok":true,"data":{"status":"ok","url":"http://127.0.0.1:49152/","lockPath":"/tmp/daemon.lock","workspaceRoot":"/tmp/ws"}}"#;
        assert_eq!(
            parse_sidecar_startup_url(single_line).as_deref(),
            Some("http://127.0.0.1:49152")
        );
        let info = parse_sidecar_startup_info(single_line).unwrap();
        assert_eq!(info.url, "http://127.0.0.1:49152");
        assert_eq!(info.port, 49152);
        assert_eq!(
            info.lock_path.as_deref(),
            Some(std::path::Path::new("/tmp/daemon.lock"))
        );
        assert_eq!(
            info.workspace_root.as_deref(),
            Some(std::path::Path::new("/tmp/ws"))
        );

        let pretty_multiline = "{\n  \"ok\": true,\n  \"data\": {\n    \"status\": \"ok\",\n    \"url\": \"http://127.0.0.1:51234\"\n  },\n  \"requestId\": \"req-1\"\n}\n";
        assert_eq!(
            parse_sidecar_startup_url(pretty_multiline).as_deref(),
            Some("http://127.0.0.1:51234")
        );
    }

    #[test]
    fn mints_human_session_token_over_loopback_tcp() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = stream.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]);
            assert!(req.contains("POST /api/v1/auth/workbench-session HTTP/1.1"));
            assert!(req.contains("X-Cowok-Workbench-Secret: sec-test-123"));
            let body = r#"{"sessionToken":"cwk_human_test_123","role":"editor"}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(resp.as_bytes()).unwrap();
        });
        let token = mint_desktop_human_session_token(port, "sec-test-123");
        handle.join().unwrap();
        assert_eq!(token.as_deref(), Some("cwk_human_test_123"));
    }

    #[test]
    fn reads_daemon_nonce_from_regular_lockfile() {
        let dir = std::env::temp_dir().join(format!("cowok-tauri-lock-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let lock_file = dir.join("daemon.lock");
        std::fs::write(&lock_file, r#"{"pid":1,"daemon_nonce":"nonce-abc-123"}"#).unwrap();
        assert_eq!(
            read_daemon_nonce_from_lock(&lock_file).as_deref(),
            Some("nonce-abc-123")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_loopback_or_malformed_sidecar_urls() {
        assert_eq!(
            parse_sidecar_startup_url(r#"{"data":{"url":"https://evil.example:4170"}}"#),
            None
        );
        assert_eq!(
            parse_sidecar_startup_url(r#"{"data":{"url":"http://127.0.0.1:0"}}"#),
            None
        );
        assert_eq!(parse_sidecar_startup_url("not-json"), None);
    }

    #[test]
    fn ut_native_folder_pick_result_serializes_for_fe_schema() {
        let picked = crate::NativeFolderPickResult {
            cancelled: false,
            path: Some("/Users/demo/cowok-brand-product-system".to_string()),
            is_git_repo: true,
        };
        let json_val = serde_json::to_value(&picked).unwrap();
        assert_eq!(json_val["cancelled"], false);
        assert_eq!(json_val["path"], "/Users/demo/cowok-brand-product-system");
        assert_eq!(json_val["is_git_repo"], true);

        let dir = std::env::temp_dir().join(format!("cowok-pick-init-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        assert_eq!(
            crate::resolve_initial_picker_dir(Some(&dir.display().to_string())).as_deref(),
            Some(dir.as_path())
        );
        assert!(crate::resolve_initial_picker_dir(Some("")).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
