// @story 12.2
// @implements AC-01, AC-04 (Tauri v2 Desktop Sidecar Lifecycle, Rust-Main-Mediated Folder Picker & Drag-and-Drop HMAC Capability Preload Bridge, Compile-Time Pinned Ed25519 Updater Gate)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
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
}

/// Validates and extracts a strict `http://127.0.0.1:<port>` loopback URL from pretty-printed
/// or single-line JSON emitted by `cowok-design up --port 0 --no-open --json`.
/// Non-loopback or malformed URLs are rejected.
pub(crate) fn parse_sidecar_startup_url(raw: &str) -> Option<String> {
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
                            return Some(format!("http://127.0.0.1:{port}"));
                        }
                    }
                }
            }
        }
        scan_from = start + 1;
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopBootStatus {
    pub channel: &'static str,
    pub sidecar_url: Option<String>,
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

/// Opens the native OS folder picker strictly inside Rust main and mints a least-privilege
/// `WorkspaceRead` opaque HMAC capability token. WebView NEVER supplies a raw host path or
/// chooses an elevated scope; only the opaque `HmacCapabilityToken` crosses IPC.
#[tauri::command]
fn pick_workspace_capability(
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopHostState>,
) -> Result<Option<HmacCapabilityToken>, String> {
    let Some(picked_folder) = app.dialog().file().blocking_pick_folder() else {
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

#[tauri::command]
fn get_desktop_boot_status(
    state: tauri::State<'_, DesktopHostState>,
) -> Result<DesktopBootStatus, String> {
    let sidecar_url = state
        .sidecar_loopback_url
        .lock()
        .map_err(|_| "DESKTOP_STATE_LOCK_POISONED".to_string())?
        .clone();
    Ok(DesktopBootStatus {
        channel: "desktop",
        sidecar_url,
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

fn spawn_sidecar_daemon(app: &tauri::App) {
    let Ok(cmd) = app.shell().sidecar("cowok-design") else {
        eprintln!(
            "[cowok-desktop] cowok-design sidecar binary missing from bundle; skipping spawn"
        );
        return;
    };
    let Ok((mut rx, child)) = cmd
        .args(["up", "--port", "0", "--no-open", "--json"])
        .spawn()
    else {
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
                    if let Some(url) = parse_sidecar_startup_url(&stdout_buf) {
                        resolved = true;
                        stdout_buf.clear();
                        let st = handle.state::<DesktopHostState>();
                        if let Ok(mut url_guard) = st.sidecar_loopback_url.lock() {
                            *url_guard = Some(url.clone());
                        }
                        let _ = handle.emit(
                            SIDECAR_READY_EVENT,
                            SidecarReadyPayload { sidecar_url: url },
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
            pick_workspace_capability,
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
    use super::parse_sidecar_startup_url;

    #[test]
    fn accepts_strict_loopback_sidecar_startup_json() {
        let single_line = r#"{"ok":true,"data":{"status":"ok","url":"http://127.0.0.1:49152/"}}"#;
        assert_eq!(
            parse_sidecar_startup_url(single_line).as_deref(),
            Some("http://127.0.0.1:49152")
        );

        let pretty_multiline = "{\n  \"ok\": true,\n  \"data\": {\n    \"status\": \"ok\",\n    \"url\": \"http://127.0.0.1:51234\"\n  },\n  \"requestId\": \"req-1\"\n}\n";
        assert_eq!(
            parse_sidecar_startup_url(pretty_multiline).as_deref(),
            Some("http://127.0.0.1:51234")
        );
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
}
