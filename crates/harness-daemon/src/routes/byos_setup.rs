// @story 16.2
// @implements AC-04, AC-05 (Async Native CLI Installer, Detached Browser OAuth & Real Isolated Multi-Account Engine)
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use bot_fleet::byos_profiles::isolation_mode_for_provider_profile;
use bot_fleet::{
    canonical_byos_flagship_provider_id, default_isolation_mode_for_provider,
    ensure_safe_profile_dir_for_tenant, extract_safe_oauth_url,
    format_scoped_login_command_for_tenant, get_byos_one_click_spec,
    is_allowed_official_installer_url, resolve_provider_profile_dir_for_tenant,
    slugify_account_label_to_profile_key, validate_profile_key, ByosOneClickSetupSpec,
    ProfileIsolationMode, COWOK_DESIGN_DIR,
};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::{map_sqlite_error, retry_on_busy};
use uuid::Uuid;

use crate::daemon_auth::FlowPrincipal;
use crate::routes::doctor_vault::{
    resolve_cli_binary_path_pub, resolve_explicit_ollama_socket_addr,
    run_argv_only_command_bounded_pub, validate_config_file_non_empty_pub,
};
use crate::routes::legacy_workbench_v6::{run_db, validate_ssrf_safe_url};
use crate::routes::DaemonAppState;

const INSTALL_JOB_TIMEOUT_MS: u64 = 180_000;
const LOGIN_COOLDOWN_SECS: u64 = 10;
const DETACHED_LOGIN_PEEK_MS: u64 = 4_000;
const MAX_INSTALL_SCRIPT_BYTES: usize = 2 * 1024 * 1024;
const MAX_BYOS_INSTALL_JOBS: usize = 64;
const INSTALL_CACHE_DIR: &str = "install-cache";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ByosSetupRequest {
    pub provider_id: String,
    #[serde(default = "default_byos_setup_action")]
    pub action: String,
    #[serde(default)]
    pub account_label: Option<String>,
    #[serde(default)]
    pub profile_key: Option<String>,
}

fn default_byos_setup_action() -> String {
    "detect".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ByosInstallStartRequest {
    pub provider_id: String,
    #[serde(default)]
    pub confirmed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByosInstallJobDto {
    pub job_id: String,
    pub provider_id: String,
    #[serde(skip_serializing)]
    pub tenant_id: String,
    pub phase: String,
    pub progress_pct: u8,
    pub installed: bool,
    pub message: String,
    pub manual_command: String,
    pub official_docs_url: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ByosAccountDto {
    pub id: String,
    pub provider_id: String,
    pub account_label: String,
    pub profile_key: String,
    pub profile_isolation_mode: String,
    pub auth_method: String,
    pub is_active: bool,
    pub switch_policy: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cooldown_until: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByosSetupResponse {
    pub provider_id: String,
    pub display_name: String,
    pub installed: bool,
    pub authenticated: bool,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_label: Option<String>,
    pub profile_key: String,
    pub profile_isolation_mode: String,
    pub switch_policy: String,
    pub message: String,
    pub setup_steps: Vec<String>,
    pub accounts: Vec<ByosAccountDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_command: Option<String>,
    #[serde(default)]
    pub already_in_progress: bool,
    #[serde(default)]
    pub requires_terminal_interaction: bool,
    pub manual_unix_cmd: String,
    pub manual_windows_cmd: String,
    pub official_docs_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByosAccountsListResponse {
    pub accounts: Vec<ByosAccountDto>,
    pub switch_policy: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwitchByosAccountRequest {
    pub provider_id: String,
    pub account_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchByosAccountResponse {
    pub active_account: ByosAccountDto,
    pub switch_policy: String,
    pub switch_epoch: u64,
    pub profile_isolation_mode: String,
    pub auth_status: String,
    pub login_command: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateByosAccountRequest {
    pub account_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateByosAccountResponse {
    pub account: ByosAccountDto,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteByosAccountResponse {
    pub removed_account_id: String,
    pub provider_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub promoted_account_id: Option<String>,
    pub accounts: Vec<ByosAccountDto>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ByosSsotErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct ByosSsotErrorBody {
    error: ByosSsotErrorDetail,
}

pub(crate) fn byos_ssot_err(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
    field: Option<&str>,
    request_id: &str,
) -> Response {
    (
        status,
        Json(ByosSsotErrorBody {
            error: ByosSsotErrorDetail {
                code: code.to_string(),
                message: message.into(),
                field: field.map(str::to_string),
                request_id: request_id.to_string(),
            },
        }),
    )
        .into_response()
}

pub(crate) fn byos_harness_err(err: domain::HarnessError, op: &str, request_id: &str) -> Response {
    match err {
        domain::HarnessError::SqliteBusy { .. } => byos_ssot_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            format!("Database busy during {op}; retry shortly"),
            None,
            request_id,
        ),
        other => byos_ssot_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Storage failure during {op}: {other}"),
            None,
            request_id,
        ),
    }
}

fn byos_setup_steps_for(
    spec: &ByosOneClickSetupSpec,
    tenant_id: &str,
    profile_key: &str,
) -> Vec<String> {
    match spec.provider_id {
        "agy" => vec![
            "Cài đặt chính chủ Google Antigravity (agy) và kiểm tra hồ sơ cục bộ.".to_string(),
            format!(
                "Đăng nhập tài khoản Google Antigravity qua trình duyệt (lệnh dự phòng: {}).",
                format_scoped_login_command_for_tenant(tenant_id, "agy", profile_key)
            ),
            if profile_key == "default" {
                if cfg!(target_os = "macos") {
                    "Trên macOS, agy CLI lưu phiên OAuth trong macOS Keychain dùng chung với Antigravity 2.0 (chỉ 1 tài khoản Google hoạt động tại một thời điểm). Muốn dùng 2 tài khoản song song, thêm Gemini API Key trong BYOK Vault.".to_string()
                } else {
                    "Hồ sơ agy mặc định dùng chung OS Keychain trên máy (SHARED_OS_KEYCHAIN); tạo hồ sơ phụ để tách biệt qua biến HOME riêng (ISOLATED_HOME).".to_string()
                }
            } else {
                "Hồ sơ agy phụ tách biệt qua biến HOME riêng (ISOLATED_HOME) và luôn chuyển tài khoản thủ công.".to_string()
            },
        ],
        "claude" => vec![
            "Cài đặt Claude Code chính chủ (không cần Node.js/npm).".to_string(),
            format!(
                "Xác thực tài khoản qua trình duyệt (lệnh dự phòng: {}).",
                format_scoped_login_command_for_tenant(tenant_id, "claude", profile_key)
            ),
            "Tạo hồ sơ Standby cách ly (CLAUDE_CONFIG_DIR) và chuyển thủ công giữa các tài khoản."
                .to_string(),
        ],
        "codex" => vec![
            "Cài đặt OpenAI Codex CLI chính chủ.".to_string(),
            format!(
                "Đăng nhập ChatGPT / Codex qua trình duyệt (lệnh dự phòng: {}).",
                format_scoped_login_command_for_tenant(tenant_id, "codex", profile_key)
            ),
            "Quản lý hồ sơ Standby cách ly (CODEX_HOME) và chuyển thủ công khi hết hạn mức."
                .to_string(),
        ],
        "github-copilot" => vec![
            "Đảm bảo GitHub CLI (gh) hoặc Copilot CLI đã cài đặt.".to_string(),
            "Đăng nhập bằng `gh auth login --web` qua trình duyệt.".to_string(),
            "Chuyển thủ công giữa các tài khoản GitHub qua `gh auth switch`.".to_string(),
        ],
        "opencode" => vec![
            "Cài đặt OpenCode CLI (`curl -fsSL https://opencode.ai/install | bash` hoặc `npm i -g opencode-ai`).".to_string(),
            "Đăng nhập hoặc cấu hình provider tại `~/.local/share/opencode/auth.json` hoặc `~/.config/opencode/opencode.jsonc`.".to_string(),
            "Tạo hồ sơ Standby cách ly nếu cần tách nhiều cấu hình OpenCode.".to_string(),
        ],
        _ => vec![
            "Cài đặt và khởi động Ollama Local Runtime trên máy.".to_string(),
            "Tải model cục bộ (`ollama pull`) để chạy 100% offline.".to_string(),
        ],
    }
}

fn resolve_byos_flagship_binary(spec: &ByosOneClickSetupSpec) -> Option<PathBuf> {
    if let Some(p) = resolve_cli_binary_path_pub(spec.command) {
        return Some(p);
    }
    if let Some(fb) = spec.fallback_command {
        return resolve_cli_binary_path_pub(fb);
    }
    None
}

fn resolve_login_binary(spec: &ByosOneClickSetupSpec) -> Option<PathBuf> {
    if let Some(lb) = spec.login_binary {
        if let Some(p) = resolve_cli_binary_path_pub(lb) {
            return Some(p);
        }
    }
    resolve_byos_flagship_binary(spec)
}

pub(crate) fn check_passive_auth_in_home(provider_id: &str, home: &Path, check_env: bool) -> bool {
    let env_keys: &[&str] = match provider_id {
        "claude" => &["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
        "codex" => &["OPENAI_API_KEY", "CODEX_API_KEY"],
        "agy" => &["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTIGRAVITY_API_KEY"],
        "github-copilot" => &["GITHUB_TOKEN", "GH_TOKEN"],
        "opencode" => &["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
        "ollama" => &["OLLAMA_API_KEY"],
        _ => &[],
    };
    if check_env
        && env_keys
            .iter()
            .any(|k| std::env::var(k).is_ok_and(|v| !v.trim().is_empty()))
    {
        return true;
    }
    let subpaths: &[&str] = match provider_id {
        "claude" => &[".claude/.credentials.json", ".claude.json"],
        "codex" => &[".codex/auth.json"],
        "agy" => &[
            ".gemini/antigravity-cli/antigravity-oauth-token",
            ".gemini/oauth_creds.json",
            ".gemini/google_accounts.json",
        ],
        "github-copilot" => &[".config/github-copilot/hosts.json", ".config/gh/hosts.yml"],
        "opencode" => &[
            ".local/share/opencode/auth.json",
            ".config/opencode/opencode.jsonc",
        ],
        "ollama" => &[".ollama/id_ed25519"],
        _ => &[],
    };
    subpaths
        .iter()
        .any(|rel| validate_config_file_non_empty_pub(&home.join(rel)))
}

fn probe_cli_auth_status_sync(
    spec: &ByosOneClickSetupSpec,
    home_dir: &Path,
    tenant_id: &str,
    profile_key: &str,
) -> (bool, Option<PathBuf>, ProfileIsolationMode, bool) {
    let isolation_mode = isolation_mode_for_provider_profile(spec.provider_id, profile_key);
    if profile_key == "default" {
        let passive_ok = if spec.provider_id == "ollama" {
            let live_daemon_ok = resolve_explicit_ollama_socket_addr(None).is_some_and(|sa| {
                std::net::TcpStream::connect_timeout(&sa, Duration::from_millis(200)).is_ok()
            });
            live_daemon_ok || check_passive_auth_in_home("ollama", home_dir, true)
        } else {
            check_passive_auth_in_home(spec.provider_id, home_dir, true)
        };
        return (passive_ok, None, isolation_mode, false);
    }

    let Ok(Some(profile_dir)) =
        resolve_provider_profile_dir_for_tenant(home_dir, tenant_id, spec.provider_id, profile_key)
    else {
        return (
            check_passive_auth_in_home(spec.provider_id, home_dir, true),
            None,
            isolation_mode,
            false,
        );
    };

    if !profile_dir.is_dir() {
        return (false, Some(profile_dir), isolation_mode, true);
    }

    let was_empty = fs::read_dir(&profile_dir)
        .map(|mut it| it.next().is_none())
        .unwrap_or(true);

    let authed = match spec.provider_id {
        "claude" => {
            validate_config_file_non_empty_pub(&profile_dir.join(".credentials.json"))
                || validate_config_file_non_empty_pub(&profile_dir.join(".claude.json"))
        }
        "codex" => validate_config_file_non_empty_pub(&profile_dir.join("auth.json")),
        "agy" => check_passive_auth_in_home("agy", &profile_dir, false),
        _ => false,
    };

    (authed, Some(profile_dir), isolation_mode, was_empty)
}

pub(crate) fn load_byos_accounts_for_tenant_sync(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    provider_filter: Option<&str>,
) -> Result<Vec<ByosAccountDto>, rusqlite::Error> {
    let mut out = Vec::new();
    let mut map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<ByosAccountDto> {
        let is_active_int: i64 = r.get(6)?;
        Ok(ByosAccountDto {
            id: r.get(0)?,
            provider_id: r.get(1)?,
            account_label: r.get(2)?,
            profile_key: r.get(3)?,
            profile_isolation_mode: r.get(4)?,
            auth_method: r.get(5)?,
            is_active: is_active_int != 0,
            switch_policy: r.get(7)?,
            cooldown_until: r.get(8)?,
            last_error_code: r.get(9)?,
        })
    };
    if let Some(pid) = provider_filter {
        let norm = canonical_byos_flagship_provider_id(pid);
        let mut stmt = conn.prepare(
            "SELECT id, provider_id, account_label, profile_key, profile_isolation_mode, auth_method, is_active, switch_policy, cooldown_until, last_error_code
             FROM byos_accounts
             WHERE tenant_id = ?1 AND (provider_id = ?2 OR provider_id = ?3)
             ORDER BY is_active DESC, updated_at DESC",
        )?;
        let rows = stmt.query_map(params![tenant_id, pid, norm], &mut map_row)?;
        for row in rows {
            out.push(row?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, provider_id, account_label, profile_key, profile_isolation_mode, auth_method, is_active, switch_policy, cooldown_until, last_error_code
             FROM byos_accounts
             WHERE tenant_id = ?1
             ORDER BY provider_id ASC, is_active DESC, updated_at DESC",
        )?;
        let rows = stmt.query_map(params![tenant_id], &mut map_row)?;
        for row in rows {
            out.push(row?);
        }
    }
    Ok(out)
}

fn reconcile_byos_login_row_sync(
    conn: &mut rusqlite::Connection,
    tenant_id: &str,
    provider_id: &str,
    profile_key: &str,
    detected_label: Option<&str>,
    now_ms: i64,
) -> Result<bool, rusqlite::Error> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let existing: Option<(String, String)> = tx
        .query_row(
            "SELECT id, account_label FROM byos_accounts
             WHERE tenant_id = ?1 AND provider_id = ?2 AND profile_key = ?3
             LIMIT 1",
            params![tenant_id, provider_id, profile_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((eid, prev_label)) = existing else {
        tx.commit()?;
        return Ok(false);
    };
    let mut final_label = prev_label.clone();
    if let Some(detected) = detected_label.map(str::trim).filter(|s| !s.is_empty()) {
        if !prev_label.contains('@') || prev_label.trim().is_empty() {
            let clash: Option<String> = tx
                .query_row(
                    "SELECT id FROM byos_accounts
                     WHERE tenant_id = ?1 AND provider_id = ?2 AND account_label = ?3 AND id != ?4
                     LIMIT 1",
                    params![tenant_id, provider_id, detected, eid],
                    |r| r.get(0),
                )
                .optional()?;
            if clash.is_none() {
                final_label = detected.to_string();
            }
        }
    }
    let active_count: i64 = tx.query_row(
        "SELECT COUNT(*) FROM byos_accounts WHERE tenant_id = ?1 AND provider_id = ?2 AND is_active = 1",
        params![tenant_id, provider_id],
        |r| r.get(0),
    )?;
    if active_count == 0 {
        tx.execute(
            "UPDATE byos_accounts
             SET account_label = ?1, auth_method = 'cli_oauth', is_active = 1,
                 cooldown_until = NULL, last_error_code = NULL, updated_at = ?2
             WHERE id = ?3 AND tenant_id = ?4",
            params![final_label, now_ms, eid, tenant_id],
        )?;
    } else {
        tx.execute(
            "UPDATE byos_accounts
             SET account_label = ?1, auth_method = 'cli_oauth',
                 cooldown_until = NULL, last_error_code = NULL, updated_at = ?2
             WHERE id = ?3 AND tenant_id = ?4",
            params![final_label, now_ms, eid, tenant_id],
        )?;
    }
    tx.commit()?;
    Ok(true)
}

fn spawn_detached_byos_login(
    bin: &Path,
    args: &[&str],
    extra_env: &[(&str, &str)],
    on_exit: Option<Box<dyn FnOnce(bool) + Send + 'static>>,
) -> Result<(Option<String>, String), String> {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(args).env_clear();
    for var in [
        "HOME",
        "PATH",
        "USER",
        "LOGNAME",
        "TERM",
        "LANG",
        "TMPDIR",
        "SHELL",
        "SSH_AUTH_SOCK",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "DBUS_SESSION_BUS_ADDRESS",
    ] {
        if let Ok(val) = std::env::var(var) {
            cmd.env(var, val);
        }
    }
    for (k, v) in extra_env {
        if v.is_empty() {
            cmd.env_remove(k);
        } else {
            cmd.env(k, v);
        }
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed starting {}: {e}", bin.display()))?;

    let shared_buf = Arc::new((Mutex::new(String::new()), Condvar::new()));
    let drain_pipe = |mut reader: Box<dyn Read + Send>, buf: Arc<(Mutex<String>, Condvar)>| {
        std::thread::spawn(move || {
            let mut chunk = [0u8; 2048];
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&chunk[..n]);
                let (lock, cv) = &*buf;
                if let Ok(mut guard) = lock.lock() {
                    if guard.len() < 8192 {
                        guard.push_str(&text);
                    }
                    cv.notify_all();
                }
            }
        });
    };

    if let Some(stdout) = child.stdout.take() {
        drain_pipe(Box::new(stdout), Arc::clone(&shared_buf));
    }
    if let Some(stderr) = child.stderr.take() {
        drain_pipe(Box::new(stderr), Arc::clone(&shared_buf));
    }

    // Reap in a detached background thread WITHOUT killing the child so interactive browser OAuth completes.
    // Once the CLI exits, run optional reconciliation hook so `cli_oauth_pending` transitions to `cli_oauth`.
    std::thread::spawn(move || {
        let exited_ok = child.wait().map(|s| s.success()).unwrap_or(false);
        if let Some(cb) = on_exit {
            cb(exited_ok);
        }
    });

    let deadline = Instant::now() + Duration::from_millis(DETACHED_LOGIN_PEEK_MS);
    let (lock, cv) = &*shared_buf;
    let captured: String;
    let mut auth_url = None;
    let mut guard = lock.lock().unwrap_or_else(|p| p.into_inner());
    loop {
        if let Some(url) = extract_safe_oauth_url(&guard) {
            auth_url = Some(url);
            captured = guard.clone();
            break;
        }
        let now = Instant::now();
        if now >= deadline {
            captured = guard.clone();
            break;
        }
        let wait_res = cv.wait_timeout(guard, deadline.saturating_duration_since(now));
        match wait_res {
            Ok((next_g, timeout)) => {
                guard = next_g;
                if timeout.timed_out() {
                    auth_url = extract_safe_oauth_url(&guard);
                    captured = guard.clone();
                    break;
                }
            }
            Err(poisoned) => {
                let (g, _) = poisoned.into_inner();
                captured = g.clone();
                auth_url = extract_safe_oauth_url(&captured);
                break;
            }
        }
    }

    let safe_snippet = bot_fleet::redact_secrets_from_text(&captured, &[]);
    Ok((auth_url, safe_snippet.chars().take(240).collect()))
}

struct TempInstallScriptGuard(PathBuf);
impl Drop for TempInstallScriptGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

async fn download_official_installer_script(
    url: &str,
    provider_id: &str,
) -> Result<TempInstallScriptGuard, String> {
    if !is_allowed_official_installer_url(url) {
        return Err("Installer URL rejected by official provider allowlist.".to_string());
    }
    validate_ssrf_safe_url(url, false)
        .map_err(|err| format!("Installer URL failed SSRF validation: {err:?}"))?;

    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.error("Too many redirects on installer URL");
        }
        if is_allowed_official_installer_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Redirect left official installer host allowlist")
        }
    });
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .redirect(policy)
        .https_only(true)
        .build()
        .map_err(|e| format!("Failed building HTTPS installer client: {e}"))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Failed downloading official installer: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Official installer download returned HTTP {}",
            resp.status().as_u16()
        ));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading installer payload: {e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_INSTALL_SCRIPT_BYTES {
        return Err("Official installer script size out of safe bounds (1B..2MB).".to_string());
    }

    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "HOME directory is unavailable".to_string())?;
    let cowok_dir = home.join(COWOK_DESIGN_DIR);
    let cache_dir = cowok_dir.join(INSTALL_CACHE_DIR);
    for dir in [&cowok_dir, &cache_dir] {
        match fs::symlink_metadata(dir) {
            Ok(m) if m.file_type().is_symlink() || !m.file_type().is_dir() => {
                return Err(format!(
                    "Unsafe install cache directory '{}'",
                    dir.display()
                ));
            }
            Ok(_) => {}
            Err(_) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    fs::DirBuilder::new()
                        .mode(0o700)
                        .create(dir)
                        .map_err(|e| format!("Failed creating install cache: {e}"))?;
                }
                #[cfg(not(unix))]
                fs::create_dir_all(dir)
                    .map_err(|e| format!("Failed creating install cache: {e}"))?;
            }
        }
    }

    let script_path = cache_dir.join(format!("install-{provider_id}-{}.sh", Uuid::new_v4()));
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o700)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&script_path)
            .map_err(|e| format!("Failed staging installer script: {e}"))?;
        f.write_all(&bytes)
            .and_then(|_| f.sync_all())
            .map_err(|e| format!("Failed writing installer script: {e}"))?;
    }
    #[cfg(not(unix))]
    {
        fs::write(&script_path, &bytes)
            .map_err(|e| format!("Failed writing installer script: {e}"))?;
    }

    Ok(TempInstallScriptGuard(script_path))
}

async fn update_install_job(
    state: &DaemonAppState,
    job_id: &str,
    phase: &str,
    progress_pct: u8,
    installed: bool,
    message: String,
) {
    let mut jobs = state.byos_install_jobs.write().await;
    if let Some(job) = jobs.get_mut(job_id) {
        job.phase = phase.to_string();
        job.progress_pct = progress_pct;
        job.installed = installed;
        job.message = message;
        job.updated_at = Utc::now().timestamp_millis();
    }
}

pub async fn start_byos_install_job_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    req: ByosInstallStartRequest,
    request_id: &str,
) -> Result<ByosInstallJobDto, Response> {
    if !req.confirmed {
        return Err(byos_ssot_err(
            StatusCode::BAD_REQUEST,
            "INSTALLATION_CONFIRMATION_REQUIRED",
            "User confirmation (`confirmed: true`) is required before downloading/installing an official provider CLI.",
            Some("confirmed"),
            request_id,
        ));
    }
    let Some(spec) = get_byos_one_click_spec(&req.provider_id) else {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "UNSUPPORTED_BYOS_CLI",
            "BYOS CLI installer supports 'agy', 'claude', 'codex', 'github-copilot', 'opencode', and 'ollama'.",
            Some("providerId"),
            request_id,
        ));
    };

    let canonical_id = spec.provider_id.to_string();
    let tenant_id = principal.tenant_id.clone();
    let already_installed = resolve_byos_flagship_binary(spec).is_some();

    let (job_id, initial_job) = {
        // Hold write lock across duplicate-check, eviction, and insert to eliminate TOCTOU race.
        let mut jobs = state.byos_install_jobs.write().await;
        if let Some(active) = jobs.values().find(|j| {
            j.tenant_id == tenant_id
                && j.provider_id == canonical_id
                && matches!(
                    j.phase.as_str(),
                    "queued" | "downloading" | "installing" | "verifying"
                )
        }) {
            return Err(byos_ssot_err(
                StatusCode::CONFLICT,
                "INSTALL_IN_PROGRESS",
                format!(
                    "An installation job ({}) is already running for {}.",
                    active.job_id, spec.display_name
                ),
                Some("providerId"),
                request_id,
            ));
        }

        // Cap retained install job history by evicting oldest terminal jobs beyond MAX_BYOS_INSTALL_JOBS.
        while jobs.len() >= MAX_BYOS_INSTALL_JOBS {
            let oldest_terminal_id = jobs
                .iter()
                .filter(|(_, j)| {
                    !matches!(
                        j.phase.as_str(),
                        "queued" | "downloading" | "installing" | "verifying"
                    )
                })
                .min_by_key(|(_, j)| j.updated_at)
                .map(|(k, _)| k.clone());
            let evict_id = oldest_terminal_id.or_else(|| {
                jobs.iter()
                    .min_by_key(|(_, j)| j.updated_at)
                    .map(|(k, _)| k.clone())
            });
            if let Some(id_to_remove) = evict_id {
                jobs.remove(&id_to_remove);
            } else {
                break;
            }
        }

        let now_ms = Utc::now().timestamp_millis();
        let job_id = Uuid::new_v4().to_string();
        let initial_job = ByosInstallJobDto {
            job_id: job_id.clone(),
            provider_id: canonical_id,
            tenant_id,
            phase: if already_installed {
                "completed".to_string()
            } else if spec.unix_install_url.is_none() {
                "manual_required".to_string()
            } else {
                "queued".to_string()
            },
            progress_pct: if already_installed { 100 } else { 5 },
            installed: already_installed,
            message: if already_installed {
                format!("{} đã có sẵn trên máy.", spec.display_name)
            } else if spec.unix_install_url.is_none() {
                format!(
                    "{} cần cài qua trình quản lý gói chính thức hoặc trang tải về.",
                    spec.display_name
                )
            } else {
                format!(
                    "Đang chuẩn bị cài đặt {} từ nguồn chính chủ...",
                    spec.display_name
                )
            },
            manual_command: spec.manual_unix_cmd.to_string(),
            official_docs_url: spec.official_docs_url.to_string(),
            updated_at: now_ms,
        };
        jobs.insert(job_id.clone(), initial_job.clone());
        (job_id, initial_job)
    };

    if already_installed || spec.unix_install_url.is_none() {
        return Ok(initial_job);
    }

    let state_bg = state.clone();
    let job_id_bg = job_id.clone();
    tokio::spawn(async move {
        let Some(install_url) = spec.unix_install_url else {
            return;
        };
        update_install_job(
            &state_bg,
            &job_id_bg,
            "downloading",
            20,
            false,
            format!("Đang tải bộ cài chính chủ của {}...", spec.display_name),
        )
        .await;

        let script_res = download_official_installer_script(install_url, spec.provider_id).await;
        match script_res {
            Ok(guard) => {
                update_install_job(
                    &state_bg,
                    &job_id_bg,
                    "installing",
                    55,
                    false,
                    format!("Đang cài đặt {} (tối đa 180 giây)...", spec.display_name),
                )
                .await;
                let script_path = guard.0.clone();
                let exec_res = tokio::task::spawn_blocking(move || {
                    let shell_bin = resolve_cli_binary_path_pub("bash")
                        .or_else(|| resolve_cli_binary_path_pub("sh"))
                        .unwrap_or_else(|| PathBuf::from("/bin/sh"));
                    let path_str = script_path.to_string_lossy().to_string();
                    run_argv_only_command_bounded_pub(
                        &shell_bin,
                        &[path_str.as_str()],
                        INSTALL_JOB_TIMEOUT_MS,
                    )
                })
                .await;
                drop(guard);

                update_install_job(
                    &state_bg,
                    &job_id_bg,
                    "verifying",
                    85,
                    false,
                    format!("Đang kiểm tra binary {} sau cài đặt...", spec.command),
                )
                .await;

                let verified = resolve_byos_flagship_binary(spec).is_some();
                match exec_res {
                    Ok(Ok((true, _))) if verified => {
                        if spec.provider_id == "agy" {
                            crate::routes::byos_quota_collector::reset_tripped_agy_versions();
                        }
                        update_install_job(
                            &state_bg,
                            &job_id_bg,
                            "completed",
                            100,
                            true,
                            format!(
                                "Đã cài đặt thành công {}. Bạn có thể đăng nhập ngay.",
                                spec.display_name
                            ),
                        )
                        .await;
                    }
                    Ok(Ok((false, out))) => {
                        update_install_job(
                            &state_bg,
                            &job_id_bg,
                            "failed",
                            100,
                            false,
                            format!(
                                "Trình cài đặt {} trả về mã lỗi ({}). Vui lòng dùng lệnh thủ công bên dưới.",
                                spec.display_name,
                                out.chars().take(120).collect::<String>()
                            ),
                        )
                        .await;
                    }
                    Ok(Ok((true, out))) => {
                        update_install_job(
                            &state_bg,
                            &job_id_bg,
                            "failed",
                            100,
                            false,
                            format!(
                                "Cài đặt {} chưa hoàn tất ({}). Vui lòng dùng lệnh thủ công bên dưới.",
                                spec.display_name,
                                out.chars().take(120).collect::<String>()
                            ),
                        )
                        .await;
                    }
                    _ => {
                        update_install_job(
                            &state_bg,
                            &job_id_bg,
                            "failed",
                            100,
                            false,
                            format!(
                                "Không thể chạy trình cài đặt {}. Vui lòng dùng lệnh thủ công.",
                                spec.display_name
                            ),
                        )
                        .await;
                    }
                }
            }
            Err(download_err) => {
                if let Some(npm_pkg) = spec.npm_fallback_package {
                    if let Some(npm_bin) = resolve_cli_binary_path_pub("npm") {
                        update_install_job(
                            &state_bg,
                            &job_id_bg,
                            "installing",
                            55,
                            false,
                            format!("Đang cài {} qua npm ({npm_pkg})...", spec.display_name),
                        )
                        .await;
                        let exec_res = tokio::task::spawn_blocking(move || {
                            run_argv_only_command_bounded_pub(
                                &npm_bin,
                                &["install", "-g", npm_pkg],
                                INSTALL_JOB_TIMEOUT_MS,
                            )
                        })
                        .await;
                        let verified = resolve_byos_flagship_binary(spec).is_some();
                        if matches!(exec_res, Ok(Ok(_))) && verified {
                            update_install_job(
                                &state_bg,
                                &job_id_bg,
                                "completed",
                                100,
                                true,
                                format!("Đã cài đặt thành công {}.", spec.display_name),
                            )
                            .await;
                            return;
                        }
                    }
                }
                update_install_job(
                    &state_bg,
                    &job_id_bg,
                    "failed",
                    100,
                    false,
                    format!("{download_err} Dùng lệnh thủ công bên dưới."),
                )
                .await;
            }
        }
    });

    Ok(initial_job)
}

pub async fn get_byos_install_job_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    job_id: &str,
    request_id: &str,
) -> Result<ByosInstallJobDto, Response> {
    let jobs = state.byos_install_jobs.read().await;
    let Some(job) = jobs.get(job_id.trim()) else {
        return Err(byos_ssot_err(
            StatusCode::NOT_FOUND,
            "INSTALL_JOB_NOT_FOUND",
            format!("BYOS install job '{job_id}' not found"),
            Some("jobId"),
            request_id,
        ));
    };
    if job.tenant_id != principal.tenant_id {
        return Err(byos_ssot_err(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Install job belongs to a different tenant",
            None,
            request_id,
        ));
    }
    Ok(job.clone())
}

pub async fn run_byos_setup_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    req: ByosSetupRequest,
    request_id: &str,
) -> Result<ByosSetupResponse, Response> {
    let Some(one_click_spec) = get_byos_one_click_spec(&req.provider_id) else {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "UNSUPPORTED_BYOS_CLI",
            "BYOS CLI setup supports 'agy', 'claude', 'codex', 'github-copilot', 'opencode', and 'ollama' (legacy 'gemini' CLI is retired)",
            Some("providerId"),
            request_id,
        ));
    };
    let provider_id = one_click_spec.provider_id.to_string();
    let action = req.action.trim().to_ascii_lowercase();
    if !matches!(
        action.as_str(),
        "detect" | "install" | "login" | "register_account"
    ) {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "action must be 'detect', 'install', 'login', or 'register_account'",
            Some("action"),
            request_id,
        ));
    }
    let custom_label = req
        .account_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect::<String>());

    let requested_profile_key = if let Some(ref raw_pk) = req.profile_key {
        validate_profile_key(raw_pk).map_err(|e| {
            byos_ssot_err(
                StatusCode::BAD_REQUEST,
                "INVALID_PROFILE_KEY",
                e.to_string(),
                Some("profileKey"),
                request_id,
            )
        })?
    } else if action == "register_account" {
        if let Some(ref lbl) = custom_label {
            slugify_account_label_to_profile_key(lbl)
        } else {
            "default".to_string()
        }
    } else {
        "default".to_string()
    };

    if action == "login" {
        let cooldown_key = format!(
            "{}:{provider_id}:{requested_profile_key}",
            principal.tenant_id
        );
        let mut cd_map = state.byos_login_cooldowns.lock().await;
        if let Some(last) = cd_map.get(&cooldown_key) {
            if last.elapsed() < Duration::from_secs(LOGIN_COOLDOWN_SECS) {
                let pool = state.registry.pool().clone();
                let tid = principal.tenant_id.clone();
                let pid = provider_id.clone();
                let req_id_cd = request_id.to_string();
                let accounts = run_db(move || {
                    let conn = pool
                        .connection()
                        .map_err(|e| byos_harness_err(e, "conn", &req_id_cd))?;
                    load_byos_accounts_for_tenant_sync(&conn, &tid, Some(&pid)).map_err(|e| {
                        byos_harness_err(map_sqlite_error(e, "load_byos"), "load_byos", &req_id_cd)
                    })
                })
                .await?;
                return Ok(ByosSetupResponse {
                    provider_id: provider_id.clone(),
                    display_name: one_click_spec.display_name.to_string(),
                    installed: resolve_byos_flagship_binary(one_click_spec).is_some(),
                    authenticated: false,
                    status: "needs_auth".to_string(),
                    account_label: custom_label,
                    profile_key: requested_profile_key.clone(),
                    profile_isolation_mode: one_click_spec
                        .default_isolation_mode
                        .as_db_str()
                        .to_string(),
                    switch_policy: bot_fleet::AccountSwitchPolicy::ManualOnly
                        .as_db_str()
                        .to_string(),
                    message: format!(
                        "Phiên đăng nhập {} vừa được mở. Vui lòng hoàn tất trên trình duyệt.",
                        one_click_spec.display_name
                    ),
                    setup_steps: byos_setup_steps_for(
                        one_click_spec,
                        &principal.tenant_id,
                        &requested_profile_key,
                    ),
                    accounts,
                    auth_url: None,
                    fallback_command: Some(format_scoped_login_command_for_tenant(
                        &principal.tenant_id,
                        &provider_id,
                        &requested_profile_key,
                    )),
                    already_in_progress: true,
                    requires_terminal_interaction: one_click_spec.requires_terminal_tui,
                    manual_unix_cmd: one_click_spec.manual_unix_cmd.to_string(),
                    manual_windows_cmd: one_click_spec.manual_windows_cmd.to_string(),
                    official_docs_url: one_click_spec.official_docs_url.to_string(),
                });
            }
        }
        cd_map.insert(cooldown_key, Instant::now());
    }

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let req_id_owned = request_id.to_string();

    run_db(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| byos_harness_err(e, "conn", &req_id_owned))?;

        let existing_for_provider =
            load_byos_accounts_for_tenant_sync(&conn, &tenant_id, Some(&provider_id)).map_err(
                |e| byos_harness_err(map_sqlite_error(e, "load_byos"), "load_byos", &req_id_owned),
            )?;
        let label_provider = if provider_id == "github-copilot" {
            "copilot"
        } else {
            &provider_id
        };
        let home_dir = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        let default_detected_email = if existing_for_provider.is_empty() {
            crate::routes::doctor_usage::extract_cli_account_label(label_provider)
        } else {
            None
        };
        let default_already_authed = check_passive_auth_in_home(&provider_id, &home_dir, true);
        let default_has_distinct_existing_email = match (&default_detected_email, &custom_label) {
            (Some(existing_email), Some(lbl)) => {
                existing_email.contains('@') && !lbl.eq_ignore_ascii_case(existing_email)
            }
            (Some(existing_email), None) => existing_email.contains('@'),
            _ => false,
        };
        let should_isolate_new_account = !existing_for_provider.is_empty()
            || (default_already_authed && default_has_distinct_existing_email);

        let effective_profile_key = if action == "register_account" && req.profile_key.is_none() {
            if should_isolate_new_account {
                ensure_unique_isolated_profile_key(&requested_profile_key, &existing_for_provider)
            } else {
                "default".to_string()
            }
        } else {
            requested_profile_key.clone()
        };

        let mut bin_opt = resolve_byos_flagship_binary(one_click_spec);
        let mut action_note: Option<String> = None;
        let mut captured_auth_url: Option<String> = None;
        let fallback_command =
            format_scoped_login_command_for_tenant(&tenant_id, &provider_id, &effective_profile_key);

        if action == "install" && bin_opt.is_none() {
            if let Some(npm_pkg) = one_click_spec.npm_fallback_package {
                if let Some(npm_bin) = resolve_cli_binary_path_pub("npm") {
                    match run_argv_only_command_bounded_pub(
                        &npm_bin,
                        &["install", "-g", npm_pkg],
                        180_000,
                    ) {
                        Ok((true, _)) => {
                            bin_opt = resolve_byos_flagship_binary(one_click_spec);
                            action_note = Some(format!("Đã cài đặt {} qua npm.", one_click_spec.display_name));
                        }
                        Ok((false, out)) => {
                            action_note = Some(format!(
                                "Cài đặt {} thất bại: {}",
                                one_click_spec.display_name,
                                out.chars().take(160).collect::<String>()
                            ));
                        }
                        Err(err) => action_note = Some(err),
                    }
                } else {
                    action_note = Some(format!(
                        "Chưa tìm thấy '{}'. Dùng nút Cài đặt chính chủ hoặc chạy: {}",
                        one_click_spec.command, one_click_spec.manual_unix_cmd
                    ));
                }
            } else {
                action_note = Some(format!(
                    "Chưa tìm thấy '{}'. Dùng nút Cài đặt chính chủ hoặc chạy: {}",
                    one_click_spec.command, one_click_spec.manual_unix_cmd
                ));
            }
        } else if action == "login" {
            if let Some(login_bin) = resolve_login_binary(one_click_spec) {
                if !one_click_spec.login_args.is_empty() {
                    let mut extra_env_pairs: Vec<(String, String)> = Vec::new();
                    if effective_profile_key != "default"
                        && matches!(provider_id.as_str(), "agy" | "claude" | "codex")
                    {
                        if let Ok((pdir, _)) = ensure_safe_profile_dir_for_tenant(
                            &home_dir,
                            &tenant_id,
                            &provider_id,
                            &effective_profile_key,
                        ) {
                            let env_k = match provider_id.as_str() {
                                "claude" => "CLAUDE_CONFIG_DIR",
                                "codex" => "CODEX_HOME",
                                _ => "HOME",
                            };
                            extra_env_pairs
                                .push((env_k.to_string(), pdir.to_string_lossy().to_string()));
                        }
                    } else if provider_id == "claude" {
                        extra_env_pairs.push(("CLAUDE_CONFIG_DIR".to_string(), String::new()));
                    }
                    let borrowed: Vec<(&str, &str)> = extra_env_pairs
                        .iter()
                        .map(|(k, v)| (k.as_str(), v.as_str()))
                        .collect();
                    let pool_reconcile = pool.clone();
                    let tenant_reconcile = tenant_id.clone();
                    let provider_reconcile = provider_id.clone();
                    let profile_reconcile = effective_profile_key.clone();
                    let home_reconcile = home_dir.clone();
                    let login_bin_reconcile = login_bin.clone();
                    let on_exit: Box<dyn FnOnce(bool) + Send + 'static> =
                        Box::new(move |exited_ok| {
                            crate::routes::byos_quota_collector::invalidate_byos_quota_cache_for_tenant(
                                &tenant_reconcile,
                            );
                            if !exited_ok {
                                return;
                            }
                            let target_home = if profile_reconcile != "default" {
                                resolve_provider_profile_dir_for_tenant(
                                    &home_reconcile,
                                    &tenant_reconcile,
                                    &provider_reconcile,
                                    &profile_reconcile,
                                )
                                .ok()
                                .flatten()
                                .unwrap_or_else(|| home_reconcile.clone())
                            } else {
                                home_reconcile.clone()
                            };
                            let mut authed = check_passive_auth_in_home(
                                &provider_reconcile,
                                &target_home,
                                true,
                            );
                            let mut detected_email: Option<String> = None;
                            if provider_reconcile == "agy" {
                                let (live_email, live_src) =
                                    crate::routes::byos_quota_collector::probe_agy_live_auth_identity(
                                        &login_bin_reconcile,
                                        &target_home,
                                    );
                                if live_email.is_some() || live_src.is_some() {
                                    authed = true;
                                }
                                detected_email = live_email;
                            }
                            if !authed {
                                return;
                            }
                            if detected_email.is_none() {
                                let lbl_prov = if provider_reconcile == "github-copilot" {
                                    "copilot"
                                } else {
                                    provider_reconcile.as_str()
                                };
                                detected_email =
                                    crate::routes::doctor_usage::extract_cli_account_label_for_profile_and_tenant(
                                        lbl_prov,
                                        &home_reconcile,
                                        &tenant_reconcile,
                                        &profile_reconcile,
                                    );
                            }
                            if let Ok(mut conn_r) = pool_reconcile.connection() {
                                let _ = reconcile_byos_login_row_sync(
                                    &mut conn_r,
                                    &tenant_reconcile,
                                    &provider_reconcile,
                                    &profile_reconcile,
                                    detected_email.as_deref(),
                                    Utc::now().timestamp_millis(),
                                );
                            }
                        });
                    match spawn_detached_byos_login(
                        &login_bin,
                        one_click_spec.login_args,
                        &borrowed,
                        Some(on_exit),
                    ) {
                        Ok((url_opt, snippet)) => {
                            crate::routes::byos_quota_collector::invalidate_byos_quota_cache_for_tenant(&tenant_id);
                            captured_auth_url = url_opt;
                            action_note = Some(if captured_auth_url.is_some() {
                                format!("Đã mở trình duyệt đăng nhập {}. Hoàn tất xác thực để tự động kết nối.", one_click_spec.display_name)
                            } else if one_click_spec.requires_terminal_tui {
                                format!("{} yêu cầu xác thực tương tác. Dùng lệnh: {}", one_click_spec.display_name, fallback_command)
                            } else if snippet.is_empty() {
                                format!("Đã khởi chạy tiến trình đăng nhập {} trên máy. Hoàn tất trên trình duyệt.", one_click_spec.display_name)
                            } else {
                                format!("Đã khởi chạy đăng nhập {}: {}", one_click_spec.display_name, snippet)
                            });
                        }
                        Err(err) => action_note = Some(err),
                    }
                }
            } else {
                action_note = Some(format!(
                    "Cần cài đặt '{}' trước khi đăng nhập.",
                    one_click_spec.command
                ));
            }
        } else if action == "register_account"
            && bin_opt.is_some()
            && effective_profile_key != "default"
            && matches!(provider_id.as_str(), "agy" | "claude" | "codex")
        {
            let _ = ensure_safe_profile_dir_for_tenant(
                &home_dir,
                &tenant_id,
                &provider_id,
                &effective_profile_key,
            );
        }

        let installed = bin_opt.is_some();
        let (passive_ok, _profile_dir, isolation_mode, _was_empty) = probe_cli_auth_status_sync(
            one_click_spec,
            &home_dir,
            &tenant_id,
            &effective_profile_key,
        );

        let label_provider = if provider_id == "github-copilot" {
            "copilot"
        } else {
            &provider_id
        };
        let detected_label =
            crate::routes::doctor_usage::extract_cli_account_label_for_profile_and_tenant(
                label_provider,
                &home_dir,
                &tenant_id,
                &effective_profile_key,
            );
        let effective_label = custom_label.clone().or_else(|| detected_label.clone());
        let authenticated = installed && passive_ok;
        let now_ms = Utc::now().timestamp_millis();

        let can_persist_standby_slot = action == "register_account"
            && installed
            && effective_profile_key != "default"
            && matches!(provider_id.as_str(), "agy" | "claude" | "codex")
            && (existing_for_provider.iter().any(|a| a.is_active)
                || check_passive_auth_in_home(&provider_id, &home_dir, true));

        if authenticated || can_persist_standby_slot {
            if can_persist_standby_slot && existing_for_provider.is_empty() {
                if let Some(default_label) =
                    crate::routes::doctor_usage::extract_cli_account_label(label_provider)
                        .or_else(|| Some(format!("{} (Default)", one_click_spec.display_name)))
                {
                    let def_ref = format!("cli://{provider_id}/default");
                    let def_mode = default_isolation_mode_for_provider(&provider_id)
                        .as_db_str()
                        .to_string();
                    let _ = retry_on_busy("seed_default_byos", || {
                        conn.execute(
                            "INSERT OR IGNORE INTO byos_accounts (
                                id, tenant_id, provider_id, account_label, profile_key, profile_isolation_mode,
                                auth_method, credential_ref, is_active, switch_policy, cooldown_until,
                                last_error_code, created_at, updated_at
                             ) VALUES (?1, ?2, ?3, ?4, 'default', ?5, 'cli_oauth', ?6, 1, 'manual_only', NULL, NULL, ?7, ?7)",
                            params![
                                Uuid::new_v4().to_string(),
                                tenant_id,
                                provider_id,
                                default_label,
                                def_mode,
                                def_ref,
                                now_ms
                            ],
                        )?;
                        Ok::<(), rusqlite::Error>(())
                    });
                }
            }
            let label = effective_label.clone().unwrap_or_else(|| {
                if effective_profile_key == "default" {
                    format!("{} (Local)", one_click_spec.command)
                } else {
                    format!("{} ({effective_profile_key})", one_click_spec.display_name)
                }
            });
            let cred_ref = format!("cli://{}/{effective_profile_key}", provider_id);
            let auth_method = if authenticated {
                "cli_oauth"
            } else {
                "cli_oauth_pending"
            };
            let mode_str = isolation_mode.as_db_str().to_string();
            retry_on_busy("upsert_byos_account", || {
                let tx =
                    conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
                let existing_row: Option<(String, String)> = if effective_profile_key == "default" {
                    tx.query_row(
                        "SELECT id, account_label FROM byos_accounts
                         WHERE tenant_id = ?1 AND provider_id = ?2
                           AND (profile_key = ?3 OR account_label = ?4)
                         LIMIT 1",
                        params![tenant_id, provider_id, effective_profile_key, label],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?
                } else {
                    tx.query_row(
                        "SELECT id, account_label FROM byos_accounts
                         WHERE tenant_id = ?1 AND provider_id = ?2 AND profile_key = ?3
                         LIMIT 1",
                        params![tenant_id, provider_id, effective_profile_key],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?
                };
                if let Some((eid, prev_label)) = existing_row {
                    let desired = if let Some(ref lbl) = custom_label {
                        lbl.clone()
                    } else if let Some(ref detected) = detected_label {
                        if action == "detect"
                            && detected.contains('@')
                            && !prev_label.is_empty()
                            && !prev_label.contains('@')
                        {
                            format!("{prev_label} ({detected})")
                        } else {
                            label.clone()
                        }
                    } else {
                        prev_label.clone()
                    };
                    let clash: Option<String> = tx
                        .query_row(
                            "SELECT id FROM byos_accounts
                             WHERE tenant_id = ?1 AND provider_id = ?2 AND account_label = ?3 AND id != ?4
                             LIMIT 1",
                            params![tenant_id, provider_id, desired, eid],
                            |r| r.get(0),
                        )
                        .optional()?;
                    let final_label = if clash.is_some() {
                        format!("{desired} ({effective_profile_key})")
                    } else {
                        desired
                    };
                    tx.execute(
                        "UPDATE byos_accounts
                         SET account_label = ?1, profile_key = ?2, profile_isolation_mode = ?3,
                             auth_method = ?4, credential_ref = ?5, updated_at = ?6
                         WHERE id = ?7",
                        params![
                            final_label,
                            effective_profile_key,
                            mode_str,
                            auth_method,
                            cred_ref,
                            now_ms,
                            eid
                        ],
                    )?;
                } else {
                    let clash: Option<String> = tx
                        .query_row(
                            "SELECT id FROM byos_accounts
                             WHERE tenant_id = ?1 AND provider_id = ?2 AND account_label = ?3
                             LIMIT 1",
                            params![tenant_id, provider_id, label],
                            |r| r.get(0),
                        )
                        .optional()?;
                    let insert_label = if clash.is_some() {
                        format!("{label} ({effective_profile_key})")
                    } else {
                        label.clone()
                    };
                    let active_count: i64 = tx.query_row(
                        "SELECT COUNT(*) FROM byos_accounts WHERE tenant_id = ?1 AND provider_id = ?2 AND is_active = 1",
                        params![tenant_id, provider_id],
                        |r| r.get(0),
                    )?;
                    let is_active_int = if active_count == 0 && authenticated { 1 } else { 0 };
                    tx.execute(
                        "INSERT INTO byos_accounts (
                            id, tenant_id, provider_id, account_label, profile_key, profile_isolation_mode,
                            auth_method, credential_ref, is_active, switch_policy, cooldown_until,
                            last_error_code, created_at, updated_at
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'manual_only', NULL, NULL, ?10, ?10)",
                        params![
                            Uuid::new_v4().to_string(),
                            tenant_id,
                            provider_id,
                            insert_label,
                            effective_profile_key,
                            mode_str,
                            auth_method,
                            cred_ref,
                            is_active_int,
                            now_ms
                        ],
                    )?;
                }
                tx.commit()?;
                Ok::<(), rusqlite::Error>(())
            })
            .map_err(|e| byos_harness_err(e, "upsert_byos_account", &req_id_owned))?;
        }

        let accounts = load_byos_accounts_for_tenant_sync(&conn, &tenant_id, Some(&provider_id))
            .map_err(|e| {
                byos_harness_err(
                    map_sqlite_error(e, "load_byos_accounts"),
                    "load_byos_accounts",
                    &req_id_owned,
                )
            })?;

        let status = if !installed {
            "not_installed"
        } else if authenticated {
            "ready"
        } else {
            "needs_auth"
        };
        let message = action_note.unwrap_or_else(|| match status {
            "ready" => format!(
                "{} đã sẵn sàng ({}).",
                one_click_spec.display_name,
                if isolation_mode == ProfileIsolationMode::SharedOsKeychain {
                    "Keychain dùng chung trên máy"
                } else {
                    "Chuyển tài khoản thủ công"
                }
            ),
            "needs_auth" => format!("Cần đăng nhập {} để kích hoạt.", one_click_spec.display_name),
            _ => format!("Chưa cài '{}' trên máy.", one_click_spec.command),
        });

        Ok(ByosSetupResponse {
            provider_id: provider_id.clone(),
            display_name: one_click_spec.display_name.to_string(),
            installed,
            authenticated,
            status: status.to_string(),
            account_label: if authenticated || can_persist_standby_slot {
                effective_label
            } else {
                None
            },
            profile_key: effective_profile_key.clone(),
            profile_isolation_mode: isolation_mode.as_db_str().to_string(),
            switch_policy: bot_fleet::AccountSwitchPolicy::ManualOnly
                .as_db_str()
                .to_string(),
            message,
            setup_steps: byos_setup_steps_for(one_click_spec, &tenant_id, &effective_profile_key),
            accounts,
            auth_url: captured_auth_url,
            fallback_command: Some(fallback_command),
            already_in_progress: false,
            requires_terminal_interaction: one_click_spec.requires_terminal_tui,
            manual_unix_cmd: one_click_spec.manual_unix_cmd.to_string(),
            manual_windows_cmd: one_click_spec.manual_windows_cmd.to_string(),
            official_docs_url: one_click_spec.official_docs_url.to_string(),
        })
    })
    .await
}

pub async fn list_byos_accounts_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    provider_filter: Option<String>,
    request_id: &str,
) -> Result<ByosAccountsListResponse, Response> {
    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let norm_filter = provider_filter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let req_id_owned = request_id.to_string();

    let accounts = run_db(move || {
        let conn = pool
            .connection()
            .map_err(|e| byos_harness_err(e, "conn", &req_id_owned))?;
        load_byos_accounts_for_tenant_sync(&conn, &tenant_id, norm_filter.as_deref()).map_err(|e| {
            byos_harness_err(
                map_sqlite_error(e, "list_byos_accounts"),
                "list_byos_accounts",
                &req_id_owned,
            )
        })
    })
    .await?;

    Ok(ByosAccountsListResponse {
        accounts,
        switch_policy: bot_fleet::AccountSwitchPolicy::ManualOnly
            .as_db_str()
            .to_string(),
    })
}

struct SwitchInProgressGuard(Arc<std::sync::atomic::AtomicBool>);
impl Drop for SwitchInProgressGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub async fn switch_byos_account_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    req: SwitchByosAccountRequest,
    request_id: &str,
) -> Result<SwitchByosAccountResponse, Response> {
    let provider_id = canonical_byos_flagship_provider_id(&req.provider_id);
    if provider_id.is_empty() || provider_id.len() > 64 {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Invalid providerId",
            Some("providerId"),
            request_id,
        ));
    }
    let account_id = req.account_id.trim().to_string();
    if account_id.is_empty() || account_id.len() > 80 {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Invalid accountId",
            Some("accountId"),
            request_id,
        ));
    }

    if state.byos_active_inferences.load(Ordering::SeqCst) > 0 {
        return Err(byos_ssot_err(
            StatusCode::TOO_MANY_REQUESTS,
            "BRIDGE_BUSY",
            "Không thể chuyển tài khoản BYOS khi một tác vụ AI đang chạy. Vui lòng đợi tác vụ hoàn tất.",
            Some("providerId"),
            request_id,
        ));
    }
    if state
        .byos_switch_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(byos_ssot_err(
            StatusCode::CONFLICT,
            "SWITCH_IN_PROGRESS",
            "Đang xử lý chuyển đổi tài khoản cho nhà cung cấp này.",
            Some("accountId"),
            request_id,
        ));
    }
    let _switch_guard = SwitchInProgressGuard(Arc::clone(&state.byos_switch_in_progress));

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let pid_for_cd = provider_id.clone();
    let tid_for_cd = tenant_id.clone();
    let req_id_owned = request_id.to_string();

    let (active_account, switched_to_different, target_cooldown_remaining_secs, auth_ready) = run_db(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| byos_harness_err(e, "conn", &req_id_owned))?;
        let now_ms = Utc::now().timestamp_millis();

        let target_info: Option<(String, String, String, String, Option<i64>)> = conn
            .query_row(
                "SELECT id, account_label, profile_key, profile_isolation_mode, cooldown_until
                 FROM byos_accounts WHERE id = ?1 AND tenant_id = ?2 AND provider_id = ?3",
                params![account_id, tenant_id, provider_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| {
                byos_harness_err(
                    map_sqlite_error(e, "lookup_byos_account"),
                    "switch",
                    &req_id_owned,
                )
            })?;
        let Some((_, target_label, target_profile_key, target_iso_mode, target_cooldown_until)) =
            target_info
        else {
            return Err(byos_ssot_err(
                StatusCode::NOT_FOUND,
                "BYOS_ACCOUNT_NOT_FOUND",
                format!("Account '{account_id}' not found for provider '{provider_id}'"),
                Some("accountId"),
                &req_id_owned,
            ));
        };

        let home_dir = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        if target_profile_key != "default" && matches!(provider_id.as_str(), "agy" | "claude" | "codex") {
            let _ = ensure_safe_profile_dir_for_tenant(
                &home_dir,
                &tenant_id,
                &provider_id,
                &target_profile_key,
            );
        } else if provider_id == "github-copilot" {
            let valid_gh_handle = !target_label.is_empty()
                && target_label.len() <= 39
                && target_label
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-');
            if valid_gh_handle {
                if let Some(gh_bin) = resolve_cli_binary_path_pub("gh") {
                    let _ = run_argv_only_command_bounded_pub(
                        &gh_bin,
                        &["auth", "switch", "-u", target_label.trim_start_matches('@')],
                        5_000,
                    );
                }
            }
        }

        let auth_ready = if let Some(spec) = get_byos_one_click_spec(&provider_id) {
            let (ok, _, _, _) =
                probe_cli_auth_status_sync(spec, &home_dir, &tenant_id, &target_profile_key);
            ok
        } else {
            true
        };
        let resolved_iso_mode = if provider_id == "agy" {
            isolation_mode_for_provider_profile(&provider_id, &target_profile_key)
                .as_db_str()
                .to_string()
        } else {
            target_iso_mode.clone()
        };

        let current_active_id: Option<String> = conn
            .query_row(
                "SELECT id FROM byos_accounts WHERE tenant_id = ?1 AND provider_id = ?2 AND is_active = 1 LIMIT 1",
                params![tenant_id, provider_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| {
                byos_harness_err(
                    map_sqlite_error(e, "lookup_active_byos_account"),
                    "switch",
                    &req_id_owned,
                )
            })?;

        let is_different_account = current_active_id.as_deref() != Some(account_id.as_str());
        let target_still_cooling = target_cooldown_until.filter(|cd| *cd > now_ms);

        let switched = retry_on_busy("switch_byos_account", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if is_different_account {
                tx.execute(
                    "UPDATE byos_accounts
                     SET is_active = 0, updated_at = ?3
                     WHERE tenant_id = ?1 AND provider_id = ?2 AND id != ?4",
                    params![tenant_id, provider_id, now_ms, account_id],
                )?;
                if target_still_cooling.is_some() {
                    tx.execute(
                        "UPDATE byos_accounts
                         SET is_active = 1, profile_isolation_mode = ?5, updated_at = ?4
                         WHERE id = ?1 AND tenant_id = ?2 AND provider_id = ?3",
                        params![account_id, tenant_id, provider_id, now_ms, resolved_iso_mode],
                    )?;
                } else {
                    tx.execute(
                        "UPDATE byos_accounts
                         SET is_active = 1, cooldown_until = NULL, last_error_code = NULL,
                             profile_isolation_mode = ?5, updated_at = ?4
                         WHERE id = ?1 AND tenant_id = ?2 AND provider_id = ?3",
                        params![account_id, tenant_id, provider_id, now_ms, resolved_iso_mode],
                    )?;
                }
            } else if target_iso_mode != resolved_iso_mode {
                tx.execute(
                    "UPDATE byos_accounts
                     SET profile_isolation_mode = ?5, updated_at = ?4
                     WHERE id = ?1 AND tenant_id = ?2 AND provider_id = ?3",
                    params![account_id, tenant_id, provider_id, now_ms, resolved_iso_mode],
                )?;
            }
            let row = tx.query_row(
                "SELECT id, provider_id, account_label, profile_key, profile_isolation_mode, auth_method, is_active, switch_policy, cooldown_until, last_error_code
                 FROM byos_accounts WHERE id = ?1",
                params![account_id],
                |r| {
                    let is_act: i64 = r.get(6)?;
                    Ok(ByosAccountDto {
                        id: r.get(0)?,
                        provider_id: r.get(1)?,
                        account_label: r.get(2)?,
                        profile_key: r.get(3)?,
                        profile_isolation_mode: r.get(4)?,
                        auth_method: r.get(5)?,
                        is_active: is_act != 0,
                        switch_policy: r.get(7)?,
                        cooldown_until: r.get(8)?,
                        last_error_code: r.get(9)?,
                    })
                },
            )?;
            tx.commit()?;
            Ok::<ByosAccountDto, rusqlite::Error>(row)
        })
        .map_err(|e| byos_harness_err(e, "switch_byos_account", &req_id_owned))?;

        let rem_secs = target_still_cooling.map(|cd| ((cd - now_ms) / 1000).max(1) as u64);
        Ok((switched, is_different_account, rem_secs, auth_ready))
    })
    .await?;

    if switched_to_different {
        let tracker = crate::routes::bot_fleet::shared_cooldown_tracker();
        if let Some(secs) = target_cooldown_remaining_secs {
            tracker.record_rate_limit(
                &tid_for_cd,
                &pid_for_cd,
                Some(secs),
                Some("Active BYOS account cooldown".to_string()),
            );
        } else {
            tracker.clear(&tid_for_cd, &pid_for_cd);
        }
    }

    let switch_epoch = state.byos_switch_epoch.fetch_add(1, Ordering::SeqCst) + 1;
    crate::routes::byos_quota_collector::invalidate_byos_quota_cache_for_tenant(
        &principal.tenant_id,
    );
    let iso_mode = active_account.profile_isolation_mode.clone();
    let login_command = format_scoped_login_command_for_tenant(
        &principal.tenant_id,
        &active_account.provider_id,
        &active_account.profile_key,
    );
    let auth_status = if auth_ready {
        "ready".to_string()
    } else {
        "needs_auth".to_string()
    };
    let msg = if iso_mode == ProfileIsolationMode::SharedOsKeychain.as_db_str() {
        format!(
            "Đã chọn '{}' ({}) làm tài khoản đang hoạt động (Lưu ý: {} dùng chung OS Keychain trên máy — hãy đăng xuất trong CLI nếu cần đổi phiên Google).",
            active_account.account_label, active_account.provider_id, active_account.provider_id
        )
    } else if !auth_ready {
        format!(
            "Đã chuyển sang '{}' (hồ sơ '{}'). Cần đăng nhập trình duyệt để hoàn tất phiên mới.",
            active_account.account_label, active_account.profile_key
        )
    } else {
        format!(
            "Đã chuyển thủ công sang tài khoản '{}' ({}) theo chính sách ManualOnly.",
            active_account.account_label, active_account.provider_id
        )
    };

    Ok(SwitchByosAccountResponse {
        active_account,
        switch_policy: bot_fleet::AccountSwitchPolicy::ManualOnly
            .as_db_str()
            .to_string(),
        switch_epoch,
        profile_isolation_mode: iso_mode,
        auth_status,
        login_command,
        message: msg,
    })
}

pub async fn update_byos_account_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    account_id: &str,
    req: UpdateByosAccountRequest,
    request_id: &str,
) -> Result<UpdateByosAccountResponse, Response> {
    let clean_id = account_id.trim().to_string();
    if clean_id.is_empty() || clean_id.len() > 80 {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Invalid accountId",
            Some("accountId"),
            request_id,
        ));
    }
    let trimmed_label = req.account_label.trim().to_string();
    if trimmed_label.is_empty() || trimmed_label.chars().count() > 120 {
        return Err(byos_ssot_err(
            StatusCode::BAD_REQUEST,
            "INVALID_ACCOUNT_LABEL",
            "Tên tài khoản phải từ 1 đến 120 ký tự.",
            Some("accountLabel"),
            request_id,
        ));
    }

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let req_id_owned = request_id.to_string();
    let now_ms = Utc::now().timestamp_millis();

    let updated = run_db(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| byos_harness_err(e, "conn", &req_id_owned))?;
        let row = retry_on_busy("update_byos_account", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let changed = tx.execute(
                "UPDATE byos_accounts SET account_label = ?1, updated_at = ?2 WHERE id = ?3 AND tenant_id = ?4",
                params![trimmed_label, now_ms, clean_id, tenant_id],
            )?;
            if changed == 0 {
                return Ok(None);
            }
            let acc = tx.query_row(
                "SELECT id, provider_id, account_label, profile_key, profile_isolation_mode, auth_method, is_active, switch_policy, cooldown_until, last_error_code
                 FROM byos_accounts WHERE id = ?1 AND tenant_id = ?2",
                params![clean_id, tenant_id],
                |r| {
                    let is_act: i64 = r.get(6)?;
                    Ok(ByosAccountDto {
                        id: r.get(0)?,
                        provider_id: r.get(1)?,
                        account_label: r.get(2)?,
                        profile_key: r.get(3)?,
                        profile_isolation_mode: r.get(4)?,
                        auth_method: r.get(5)?,
                        is_active: is_act != 0,
                        switch_policy: r.get(7)?,
                        cooldown_until: r.get(8)?,
                        last_error_code: r.get(9)?,
                    })
                },
            )?;
            tx.commit()?;
            Ok::<Option<ByosAccountDto>, rusqlite::Error>(Some(acc))
        })
        .map_err(|e| byos_harness_err(e, "update_byos_account", &req_id_owned))?;

        row.ok_or_else(|| {
            byos_ssot_err(
                StatusCode::NOT_FOUND,
                "BYOS_ACCOUNT_NOT_FOUND",
                "Không tìm thấy tài khoản BYOS cần cập nhật.",
                Some("accountId"),
                &req_id_owned,
            )
        })
    })
    .await?;

    Ok(UpdateByosAccountResponse {
        message: format!(
            "Đã cập nhật tên tài khoản thành '{}'.",
            updated.account_label
        ),
        account: updated,
    })
}

pub async fn delete_byos_account_for_principal(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    account_id: &str,
    request_id: &str,
) -> Result<DeleteByosAccountResponse, Response> {
    let clean_id = account_id.trim().to_string();
    if clean_id.is_empty() || clean_id.len() > 80 {
        return Err(byos_ssot_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Invalid accountId",
            Some("accountId"),
            request_id,
        ));
    }

    if state
        .byos_switch_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(byos_ssot_err(
            StatusCode::CONFLICT,
            "SWITCH_IN_PROGRESS",
            "Đang xử lý chuyển đổi tài khoản BYOS. Vui lòng thử lại sau giây lát.",
            Some("accountId"),
            request_id,
        ));
    }
    let _switch_guard = SwitchInProgressGuard(Arc::clone(&state.byos_switch_in_progress));

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let req_id_owned = request_id.to_string();
    let active_inferences = state.byos_active_inferences.load(Ordering::SeqCst);

    let (provider_id, accounts) = run_db(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| byos_harness_err(e, "conn", &req_id_owned))?;
        let existing: Option<(String, i64)> = conn
            .query_row(
                "SELECT provider_id, is_active FROM byos_accounts WHERE id = ?1 AND tenant_id = ?2",
                params![clean_id, tenant_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| {
                byos_harness_err(
                    map_sqlite_error(e, "lookup_byos_account"),
                    "delete",
                    &req_id_owned,
                )
            })?;

        let Some((provider_id, is_active)) = existing else {
            return Err(byos_ssot_err(
                StatusCode::NOT_FOUND,
                "BYOS_ACCOUNT_NOT_FOUND",
                "Không tìm thấy tài khoản BYOS cần ngắt kết nối.",
                Some("accountId"),
                &req_id_owned,
            ));
        };

        if is_active != 0 && active_inferences > 0 {
            return Err(byos_ssot_err(
                StatusCode::TOO_MANY_REQUESTS,
                "BRIDGE_BUSY",
                "Không thể ngắt kết nối tài khoản đang chạy tác vụ AI. Vui lòng đợi tác vụ hoàn tất.",
                Some("accountId"),
                &req_id_owned,
            ));
        }

        // Strictly enforce ManualOnly: deleting an active account leaves NO active account
        // until the user explicitly selects/switches another account manually.
        retry_on_busy("delete_byos_account", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            tx.execute(
                "DELETE FROM byos_accounts WHERE id = ?1 AND tenant_id = ?2",
                params![clean_id, tenant_id],
            )?;
            tx.commit()?;
            Ok::<(), rusqlite::Error>(())
        })
        .map_err(|e| byos_harness_err(e, "delete_byos_account", &req_id_owned))?;

        let remaining =
            load_byos_accounts_for_tenant_sync(&conn, &tenant_id, Some(&provider_id)).map_err(|e| {
                byos_harness_err(
                    map_sqlite_error(e, "reload_byos_accounts"),
                    "delete",
                    &req_id_owned,
                )
            })?;
        Ok((provider_id, remaining))
    })
    .await?;

    state.byos_switch_epoch.fetch_add(1, Ordering::SeqCst);
    crate::routes::byos_quota_collector::invalidate_byos_quota_cache_for_tenant(
        &principal.tenant_id,
    );
    Ok(DeleteByosAccountResponse {
        removed_account_id: account_id.trim().to_string(),
        provider_id,
        promoted_account_id: None,
        accounts,
        message: "Đã ngắt kết nối tài khoản BYOS.".to_string(),
    })
}

fn ensure_unique_isolated_profile_key(requested: &str, existing: &[ByosAccountDto]) -> String {
    let base = if requested.is_empty() || requested == "default" {
        "account"
    } else {
        requested
    };
    if !existing.iter().any(|a| a.profile_key == base) {
        return base.to_string();
    }
    for idx in 2..=99 {
        let candidate = format!("{base}-{idx}");
        if !existing.iter().any(|a| a.profile_key == candidate) {
            return candidate;
        }
    }
    format!("{base}-{}", &Uuid::new_v4().simple().to_string()[..6])
}

#[cfg(test)]
mod agy_byos_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn detects_antigravity_oauth_token_file_in_isolated_or_default_home() {
        let dir = tempdir().expect("tempdir");
        assert!(!check_passive_auth_in_home("agy", dir.path(), false));
        let token_path = dir
            .path()
            .join(".gemini/antigravity-cli/antigravity-oauth-token");
        fs::create_dir_all(token_path.parent().unwrap()).expect("mkdir");
        fs::write(&token_path, "{\"token\":\"valid\"}").expect("write");
        assert!(check_passive_auth_in_home("agy", dir.path(), false));
    }

    #[test]
    fn ensures_unique_isolated_profile_key_never_collides_with_default_or_existing() {
        let existing = vec![ByosAccountDto {
            id: "1".to_string(),
            provider_id: "agy".to_string(),
            account_label: "sub account".to_string(),
            profile_key: "sub-account".to_string(),
            profile_isolation_mode: "ISOLATED_HOME".to_string(),
            auth_method: "cli_oauth".to_string(),
            is_active: true,
            switch_policy: "manual_only".to_string(),
            cooldown_until: None,
            last_error_code: None,
        }];
        assert_eq!(
            ensure_unique_isolated_profile_key("default", &[]),
            "account"
        );
        assert_eq!(
            ensure_unique_isolated_profile_key("sub-account", &existing),
            "sub-account-2"
        );
    }

    #[test]
    fn reconcile_byos_login_transitions_pending_and_activates_when_none_active() {
        let mut conn = rusqlite::Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "CREATE TABLE byos_accounts (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                provider_id TEXT NOT NULL,
                account_label TEXT NOT NULL,
                profile_key TEXT NOT NULL,
                profile_isolation_mode TEXT NOT NULL,
                auth_method TEXT NOT NULL,
                credential_ref TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 0,
                switch_policy TEXT NOT NULL DEFAULT 'manual_only',
                cooldown_until INTEGER,
                last_error_code TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );",
        )
        .expect("schema");
        conn.execute(
            "INSERT INTO byos_accounts VALUES (
                'a1', 't1', 'agy', 'Google Antigravity #2', 'google-antigravity-2',
                'ISOLATED_HOME', 'cli_oauth_pending', 'cli://agy/google-antigravity-2',
                0, 'manual_only', NULL, NULL, 100, 100
            )",
            [],
        )
        .expect("seed");
        let updated = reconcile_byos_login_row_sync(
            &mut conn,
            "t1",
            "agy",
            "google-antigravity-2",
            Some("user@example.com"),
            200,
        )
        .expect("reconcile");
        assert!(updated);
        let (lbl, auth_m, is_act): (String, String, i64) = conn
            .query_row(
                "SELECT account_label, auth_method, is_active FROM byos_accounts WHERE id = 'a1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("query");
        assert_eq!(lbl, "user@example.com");
        assert_eq!(auth_m, "cli_oauth");
        assert_eq!(is_act, 1);
    }
}
