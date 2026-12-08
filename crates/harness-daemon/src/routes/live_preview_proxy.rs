// @story 17.8
// @implements AC-05, AC-06 (PA 1 Live Preview Reverse Proxy, Loopback SSRF/Port Guard, React Fiber Inspector Bridge & User-Chrome Verify-Live)

use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Read;
use std::net::SocketAddr;
use std::path::{Component, Path};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    body::Bytes,
    extract::{Extension, Path as AxumPath, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as B64_STD, Engine as _};
use chrono::Utc;
use domain::HarnessError;
use html_forge::visual_qc::{
    capture_dom_geometry_with_chromium, discover_local_chromium_binary,
    has_interactive_controls_in_html, BoundedDomExecutionProbe, DomProbeStatus,
};
use rand::rngs::OsRng;
use rand::RngCore;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use uuid::Uuid;

use super::legacy_specs::verify_anti_idor_with_caller;
use super::visual_qc::shared_cdp_evaluator;
use super::DaemonAppState;
use crate::daemon_auth::{is_valid_superadmin_bearer, LegacyAuthKind, VerifiedLegacyIngress};
use crate::port_binder::{bind_zero_collision_listener, ChildProcessReaper};

fn generate_csprng_128_hex_32() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(32);
    for b in bytes {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

pub const LIVE_PREVIEW_IDLE_TTL_MS: i64 = 30 * 60 * 1000;
pub const MAX_LIVE_PREVIEW_SESSIONS: usize = 256;
pub const MAX_HTML_PAYLOAD_BYTES: usize = 2_000_000;
pub const MAX_PROXY_HTML_INJECT_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_DESIGN_LOOP_CONFIG_BYTES: u64 = 64 * 1024;
pub const MAX_VERIFY_CHROME_TIMEOUT: Duration = Duration::from_secs(12);

/// Prohibited local infrastructure ports (AGENTS.md §2.3 + uxui-os FalkorDB 6390).
pub const PROHIBITED_LIVE_PREVIEW_PORTS: &[u16] = &[
    3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 6390, 7000, 11434, 54321, 54322, 54323,
    54324,
];

#[derive(Debug, Clone)]
pub struct LivePreviewSession {
    pub session_id: String,
    pub project_id: String,
    pub screen_id: String,
    pub tenant_id: String,
    pub html: Option<String>,
    pub external_target_url: Option<String>,
    pub entry_path: Option<String>,
    pub bridge_secret: String,
    pub has_3d_fx: bool,
    pub created_at_ms: i64,
    pub last_accessed_at_ms: i64,
    pub expires_at_ms: i64,
}

#[derive(Clone, Default)]
pub struct LivePreviewSessionStore {
    pub sessions: Arc<RwLock<HashMap<String, LivePreviewSession>>>,
}

impl LivePreviewSessionStore {
    pub fn new() -> Self {
        Self::default()
    }

    fn purge_expired_locked(map: &mut HashMap<String, LivePreviewSession>, now_ms: i64) -> usize {
        let before = map.len();
        map.retain(|_, s| now_ms < s.expires_at_ms);
        before.saturating_sub(map.len())
    }

    pub async fn purge_expired_at(&self, now_ms: i64) -> usize {
        let mut guard = self.sessions.write().await;
        Self::purge_expired_locked(&mut guard, now_ms)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upsert_for_screen(
        &self,
        project_id: &str,
        screen_id: &str,
        tenant_id: &str,
        html: Option<String>,
        external_target_url: Option<String>,
        entry_path: Option<String>,
        has_3d_fx: bool,
        now_ms: i64,
    ) -> LivePreviewSession {
        let mut guard = self.sessions.write().await;
        Self::purge_expired_locked(&mut guard, now_ms);

        let existing_id = guard
            .iter()
            .find(|(_, s)| s.project_id == project_id && s.screen_id == screen_id)
            .map(|(id, _)| id.clone());

        if let Some(sid) = existing_id {
            if let Some(sess) = guard.get_mut(&sid) {
                sess.tenant_id = tenant_id.to_string();
                sess.html = html;
                sess.external_target_url = external_target_url;
                sess.entry_path = entry_path;
                sess.has_3d_fx = has_3d_fx;
                sess.last_accessed_at_ms = now_ms;
                sess.expires_at_ms = now_ms.saturating_add(LIVE_PREVIEW_IDLE_TTL_MS);
                return sess.clone();
            }
        }

        while guard.len() >= MAX_LIVE_PREVIEW_SESSIONS {
            let oldest_id = guard
                .iter()
                .min_by_key(|(_, s)| s.last_accessed_at_ms)
                .map(|(id, _)| id.clone());
            if let Some(old) = oldest_id {
                guard.remove(&old);
            } else {
                break;
            }
        }

        let session_id = generate_csprng_128_hex_32();
        let bridge_secret = generate_csprng_128_hex_32();
        let session = LivePreviewSession {
            session_id: session_id.clone(),
            project_id: project_id.to_string(),
            screen_id: screen_id.to_string(),
            tenant_id: tenant_id.to_string(),
            html,
            external_target_url,
            entry_path,
            bridge_secret,
            has_3d_fx,
            created_at_ms: now_ms,
            last_accessed_at_ms: now_ms,
            expires_at_ms: now_ms.saturating_add(LIVE_PREVIEW_IDLE_TTL_MS),
        };
        guard.insert(session_id, session.clone());
        session
    }

    pub async fn get_and_touch(&self, session_id: &str, now_ms: i64) -> Option<LivePreviewSession> {
        let mut guard = self.sessions.write().await;
        Self::purge_expired_locked(&mut guard, now_ms);
        let sess = guard.get_mut(session_id)?;
        if now_ms >= sess.expires_at_ms {
            guard.remove(session_id);
            return None;
        }
        sess.last_accessed_at_ms = now_ms;
        sess.expires_at_ms = now_ms.saturating_add(LIVE_PREVIEW_IDLE_TTL_MS);
        Some(sess.clone())
    }

    pub async fn find_for_screen(
        &self,
        project_id: &str,
        screen_id: &str,
        now_ms: i64,
    ) -> Option<LivePreviewSession> {
        let mut guard = self.sessions.write().await;
        Self::purge_expired_locked(&mut guard, now_ms);
        guard
            .values()
            .find(|s| s.project_id == project_id && s.screen_id == screen_id)
            .cloned()
    }

    pub async fn stop_for_screen(&self, project_id: &str, screen_id: &str) -> Option<String> {
        let now_ms = Utc::now().timestamp_millis();
        let mut guard = self.sessions.write().await;
        Self::purge_expired_locked(&mut guard, now_ms);
        let match_id = guard
            .iter()
            .find(|(_, s)| s.project_id == project_id && s.screen_id == screen_id)
            .map(|(id, _)| id.clone());
        if let Some(ref sid) = match_id {
            guard.remove(sid);
        }
        match_id
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Detect3dRequest {
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Detect3dResponse {
    pub has_3d_fx: bool,
    pub requires_local_http: bool,
    pub signals: Vec<String>,
    pub mode_hint: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartLivePreviewRequest {
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub external_target_url: Option<String>,
    #[serde(default)]
    pub entry_path: Option<String>,
    #[serde(default)]
    pub open_in_browser: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartLivePreviewResponse {
    pub session_id: String,
    pub preview_url: String,
    pub external_target_url: Option<String>,
    pub bridge_secret: String,
    pub has_3d_fx: bool,
    pub launched_in_browser: bool,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopLivePreviewResponse {
    pub stopped: bool,
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VerifyLiveRequest {
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub preview_url: Option<String>,
    #[serde(default)]
    pub viewport_width: Option<u32>,
    #[serde(default)]
    pub viewport_height: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyLiveResponse {
    pub status: String,
    pub preview_url: String,
    pub has_3d_fx: bool,
    pub shannon_entropy: f64,
    pub idle_pixel_delta: f64,
    pub overflow_x: f64,
    pub console_error_count: usize,
    pub console_errors: Vec<String>,
    pub button_checks_total: usize,
    pub button_checks_passed: usize,
    pub poster_png_data_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesignLoopFileConfig {
    #[serde(default, alias = "targetUrl", alias = "devServerUrl", alias = "url")]
    external_target_url: Option<String>,
    #[serde(default)]
    port: Option<u16>,
    #[serde(default, alias = "entry")]
    entry_path: Option<String>,
}

fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

fn err_resp(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
    field: Option<&str>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.into(),
                field: field.map(str::to_string),
                request_id,
            },
        }),
    )
        .into_response()
}

fn require_caller<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<&'a VerifiedLegacyIngress, Response> {
    let verified = caller.ok_or_else(|| {
        err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing verified authentication credentials",
            None,
            request_id.to_string(),
        )
    })?;
    if verified.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
        return Err(err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Untrusted Bearer token rejected",
            None,
            request_id.to_string(),
        ));
    }
    Ok(verified)
}

fn require_editor_role(verified: &VerifiedLegacyIngress, request_id: &str) -> Result<(), Response> {
    let allowed = matches!(
        verified.principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    );
    if !allowed {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "INSUFFICIENT_ROLE",
            "Live preview operations require editor or admin role",
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn validate_screen_id(screen_id: &str, request_id: &str) -> Result<String, Response> {
    let trimmed = screen_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || trimmed.contains("..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
    {
        return Err(err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "screenId must be 1..=128 safe ASCII characters",
            Some("screenId"),
            request_id.to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

fn resolve_project_tenant_and_root(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<(String, String), Response> {
    let trimmed = project_id.trim();
    let project_uuid = Uuid::parse_str(trimmed).map_err(|_| {
        err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be a valid UUID",
            Some("projectId"),
            request_id.to_string(),
        )
    })?;
    match verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified)) {
        Ok(_) => {
            let conn = state.registry.pool().connection().map_err(|_| {
                err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    None,
                    request_id.to_string(),
                )
            })?;
            let row: (String, String) = conn
                .query_row(
                    "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
                    params![trimmed],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|_| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "STORAGE_ERROR",
                        "Failed querying project metadata",
                        None,
                        request_id.to_string(),
                    )
                })?
                .ok_or_else(|| {
                    err_resp(
                        StatusCode::NOT_FOUND,
                        "PROJECT_NOT_FOUND",
                        "Project not found",
                        Some("projectId"),
                        request_id.to_string(),
                    )
                })?;
            if matches!(
                verified.kind,
                LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
            ) && verified.principal.tenant_id.trim() != row.0.trim()
            {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId"),
                    request_id.to_string(),
                ));
            }
            Ok(row)
        }
        Err(HarnessError::ProjectNotFound { .. }) => Err(err_resp(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId"),
            request_id.to_string(),
        )),
        Err(_) => Err(err_resp(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Project access denied",
            Some("projectId"),
            request_id.to_string(),
        )),
    }
}

fn has_unsafe_path_tokens(path: &str) -> bool {
    if path.contains("..") || path.contains('\\') || path.contains('\0') {
        return true;
    }
    let lower = path.to_ascii_lowercase();
    lower.contains("%2e%2e")
        || lower.contains("%2e.")
        || lower.contains(".%2e")
        || lower.contains("%5c")
        || lower.contains("%00")
}

/// Validates an external live-preview URL strictly as loopback-only `http://127.0.0.1:<port>`
/// or `http://localhost:<port>`, blocking SSRF (cloud metadata, RFC1918 LAN, IPv6 remote,
/// embedded userinfo, non-HTTP schemes, decimal/short-IP host tricks) and all Prohibited Ports.
pub fn validate_loopback_preview_url(raw: &str, daemon_port: u16) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("External target URL must be 1..=2048 characters".to_string());
    }
    if trimmed.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return Err("External target URL contains control or whitespace characters".to_string());
    }
    if has_unsafe_path_tokens(trimmed) {
        return Err("Path traversal tokens are forbidden in external target URL".to_string());
    }
    let after_scheme = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("HTTP://"))
        .ok_or_else(|| "Only http:// loopback URLs are permitted".to_string())?;
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let raw_authority = &after_scheme[..authority_end];
    if raw_authority.contains('@') {
        return Err("Embedded userinfo in URL is prohibited".to_string());
    }
    let (raw_host, raw_port_str) = raw_authority
        .split_once(':')
        .ok_or_else(|| "External loopback URL must include an explicit :<port>".to_string())?;
    if raw_port_str.is_empty() || !raw_port_str.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Invalid TCP port in external target URL".to_string());
    }
    if raw_host != "127.0.0.1" && !raw_host.eq_ignore_ascii_case("localhost") {
        return Err("External target host must be strictly 127.0.0.1 or localhost".to_string());
    }

    let parsed =
        reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid external target URL: {e}"))?;
    if parsed.scheme() != "http" {
        return Err("Only http:// loopback URLs are permitted".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Embedded userinfo in URL is prohibited".to_string());
    }
    let parsed_host = parsed
        .host_str()
        .ok_or_else(|| "URL missing host".to_string())?;
    if parsed_host != "127.0.0.1" && !parsed_host.eq_ignore_ascii_case("localhost") {
        return Err(
            "External target host must resolve strictly to 127.0.0.1 or localhost".to_string(),
        );
    }
    let port = parsed
        .port()
        .ok_or_else(|| "External loopback URL must specify an explicit port".to_string())?;
    if port == 0 {
        return Err("Port 0 is invalid".to_string());
    }
    if PROHIBITED_LIVE_PREVIEW_PORTS.contains(&port) {
        return Err(format!(
            "Port {port} is a prohibited infrastructure port and cannot be proxied"
        ));
    }
    if (daemon_port > 0 && port == daemon_port)
        || (daemon_port == 0 && port == crate::lockfile::DEFAULT_DAEMON_PORT)
        || parsed.path().starts_with("/api/v1/live-preview/")
    {
        return Err("Self-proxying the harness daemon port is forbidden".to_string());
    }
    if has_unsafe_path_tokens(parsed.path()) {
        return Err("Path traversal tokens are forbidden in external target URL".to_string());
    }
    Ok(parsed)
}

pub fn is_valid_session_id(sid: &str) -> bool {
    sid.len() == 32 && sid.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Strictly parses a daemon-owned live-preview URL (either same-origin relative
/// `/api/v1/live-preview/<32-hex-sid>(/.*)?` or absolute
/// `http://127.0.0.1:<daemon_port>/api/v1/live-preview/<32-hex-sid>(/.*)?` / `localhost`).
/// Rejects userinfo `@` tricks, wrong ports, query-param spoofs, and non-hex session IDs.
pub fn parse_own_live_preview_session_id(raw_url: &str, daemon_port: u16) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty()
        || trimmed.len() > 2048
        || trimmed.bytes().any(|b| b.is_ascii_control() || b == b' ')
        || has_unsafe_path_tokens(trimmed)
    {
        return None;
    }

    let path_owned: String;
    let path_str: &str = if trimmed.starts_with('/') {
        if trimmed.starts_with("//") {
            return None;
        }
        path_owned = trimmed.split(['?', '#']).next()?.to_string();
        &path_owned
    } else {
        let after_scheme = trimmed
            .strip_prefix("http://")
            .or_else(|| trimmed.strip_prefix("HTTP://"))?;
        let authority_end = after_scheme
            .find(['/', '?', '#'])
            .unwrap_or(after_scheme.len());
        let raw_authority = &after_scheme[..authority_end];
        if raw_authority.contains('@') {
            return None;
        }
        let parsed = reqwest::Url::parse(trimmed).ok()?;
        if parsed.scheme() != "http" || !parsed.username().is_empty() || parsed.password().is_some()
        {
            return None;
        }
        let host = parsed.host_str()?;
        if host != "127.0.0.1" && !host.eq_ignore_ascii_case("localhost") {
            return None;
        }
        if daemon_port == 0 || parsed.port() != Some(daemon_port) {
            return None;
        }
        if has_unsafe_path_tokens(parsed.path()) {
            return None;
        }
        path_owned = parsed.path().to_string();
        &path_owned
    };

    let rest = path_str.strip_prefix("/api/v1/live-preview/")?;
    let sid = rest.split('/').next()?;
    if is_valid_session_id(sid) {
        Some(sid.to_string())
    } else {
        None
    }
}

fn extract_own_live_preview_subpath(raw_url: &str, session_id: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    let path = if trimmed.starts_with('/') {
        trimmed.split(['?', '#']).next().unwrap_or("")
    } else {
        let parsed = reqwest::Url::parse(trimmed).ok()?;
        let p = parsed.path().to_string();
        let prefix = format!("/api/v1/live-preview/{session_id}");
        let rest = p.strip_prefix(&prefix)?;
        let clean = rest.trim_start_matches('/');
        return if clean.is_empty() {
            None
        } else {
            Some(format!("/{clean}"))
        };
    };
    let prefix = format!("/api/v1/live-preview/{session_id}");
    let rest = path.strip_prefix(&prefix)?;
    let clean = rest.trim_start_matches('/');
    if clean.is_empty() {
        None
    } else {
        Some(format!("/{clean}"))
    }
}

fn contains_call_with_local_or_webgl_arg(
    haystack_lower: &str,
    fn_name: &str,
    check_arg: impl Fn(&str) -> bool,
) -> bool {
    let mut start = 0usize;
    while let Some(rel) = haystack_lower[start..].find(fn_name) {
        let idx = start + rel;
        let prev_ok = idx == 0
            || !haystack_lower.as_bytes()[idx - 1].is_ascii_alphanumeric()
                && haystack_lower.as_bytes()[idx - 1] != b'_';
        let after = idx + fn_name.len();
        if prev_ok {
            let tail = haystack_lower[after..].trim_start();
            if let Some(in_paren) = tail.strip_prefix('(') {
                let arg_trim = in_paren.trim_start();
                if let Some(q) = arg_trim
                    .bytes()
                    .next()
                    .filter(|b| matches!(b, b'\'' | b'"' | b'`'))
                {
                    let rest = &arg_trim[1..];
                    if let Some(end_q) = rest.find(q as char) {
                        let inner = rest[..end_q].trim();
                        if check_arg(inner) {
                            return true;
                        }
                    }
                }
            }
        }
        start = after;
    }
    false
}

fn has_module_script_tag(html_lower: &str) -> bool {
    let mut start = 0usize;
    while let Some(rel) = html_lower[start..].find("<script") {
        let tag_start = start + rel;
        let after_name = tag_start + "<script".len();
        if !html_lower
            .as_bytes()
            .get(after_name)
            .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
        {
            start = after_name;
            continue;
        }
        if let Some(end_rel) = html_lower[after_name..].find('>') {
            let attrs = &html_lower[after_name..after_name + end_rel];
            if attrs.contains("type=\"module\"")
                || attrs.contains("type='module'")
                || attrs.contains("type=module")
                || attrs.contains("type=\"importmap\"")
                || attrs.contains("type='importmap'")
            {
                return true;
            }
            start = after_name + end_rel + 1;
        } else {
            break;
        }
    }
    false
}

fn has_ext_token(text_lower: &str, ext: &str) -> bool {
    let mut start = 0usize;
    while let Some(rel) = text_lower[start..].find(ext) {
        let end = start + rel + ext.len();
        let next_ok = match text_lower.as_bytes().get(end) {
            None => true,
            Some(b) => {
                b.is_ascii_whitespace()
                    || matches!(b, b'\'' | b'"' | b'`' | b'?' | b'#' | b')' | b'>' | b',')
            }
        };
        if next_ok {
            return true;
        }
        start = end;
    }
    false
}

/// Deterministically scans HTML and asset file paths for WebGL/3D FX and local HTTP runtime signals.
pub fn detect_3d_and_runtime(html: &str, files: &[String]) -> Detect3dResponse {
    let html_lower = html.to_ascii_lowercase();
    let mut signals: Vec<String> = Vec::new();
    let mut has_3d_fx = false;
    let mut requires_local_http = false;

    if contains_call_with_local_or_webgl_arg(&html_lower, "getcontext", |arg| {
        matches!(arg, "webgl" | "webgl2" | "experimental-webgl")
    }) {
        signals.push("webgl-context".to_string());
        has_3d_fx = true;
    }

    if html.contains("THREE.")
        || html_lower.contains("from 'three'")
        || html_lower.contains("from \"three\"")
        || html_lower.contains("three.module.js")
        || html.contains("WebGLRenderer")
        || html.contains("ShaderMaterial")
    {
        signals.push("threejs".to_string());
        has_3d_fx = true;
        if html_lower.contains("from 'three'")
            || html_lower.contains("from \"three\"")
            || html_lower.contains("three.module.js")
        {
            requires_local_http = true;
        }
    }

    if html_lower.contains("@react-three/fiber") || html_lower.contains("@react-three/drei") {
        signals.push("react-three-fiber".to_string());
        has_3d_fx = true;
        requires_local_http = true;
    }

    if html.contains("gl_FragColor")
        || html.contains("gl_Position")
        || html_lower.contains("precision highp float")
        || html_lower.contains("precision mediump float")
        || html_lower.contains("#version 300 es")
    {
        signals.push("glsl-shader".to_string());
        has_3d_fx = true;
    }

    if html_lower.contains("data-cowok-3d=\"true\"")
        || html_lower.contains("data-cowok-3d='true'")
        || html_lower.contains("data-cowok-3d=\"1\"")
        || html_lower.contains("data-cowok-motion=\"shader-")
        || html_lower.contains("data-cowok-motion=\"three-")
        || [
            "ascii-glyph-matrix",
            "depth-relight-cursor",
            "aurora-silk-mesh",
            "nebula-domain-warp",
            "thermal-iridescent-field",
            "chromatic-caustics-glass",
            "anisotropic-brushed-foil",
            "sdf-metaball-telemetry",
            "kinetic-torus-wireframe",
            "faceted-prism-orbit",
        ]
        .iter()
        .any(|id| {
            html_lower.contains(&format!("data-cowok-motion=\"{id}\""))
                || html_lower.contains(&format!("data-cowok-motion='{id}'"))
        })
        || html_lower.contains("navigator.gpu")
    {
        signals.push("cowok-3d-fx".to_string());
        has_3d_fx = true;
    }

    if has_module_script_tag(&html_lower) {
        signals.push("esm-module".to_string());
        requires_local_http = true;
    }

    let has_3d_binary_in_html =
        has_ext_token(&html_lower, ".glb") || has_ext_token(&html_lower, ".gltf");
    let has_3d_binary_in_files = files.iter().any(|f| {
        let fl = f.trim().to_ascii_lowercase();
        fl.ends_with(".glb")
            || fl.ends_with(".gltf")
            || fl.ends_with(".glsl")
            || fl.ends_with(".vert")
            || fl.ends_with(".frag")
            || fl.ends_with(".wgsl")
    });
    if has_3d_binary_in_html || has_3d_binary_in_files {
        signals.push("3d-asset-file".to_string());
        has_3d_fx = true;
        requires_local_http = true;
    }

    let has_wasm = has_ext_token(&html_lower, ".wasm")
        || files
            .iter()
            .any(|f| f.trim().to_ascii_lowercase().ends_with(".wasm"));
    if has_wasm {
        signals.push("wasm-asset".to_string());
        requires_local_http = true;
    }

    if contains_call_with_local_or_webgl_arg(&html_lower, "fetch", |arg| {
        arg.starts_with("./")
            || arg.starts_with("../")
            || (arg.starts_with('/') && !arg.starts_with("//"))
    }) {
        signals.push("local-fetch".to_string());
        requires_local_http = true;
    }

    let mode_hint = if !has_3d_fx && !requires_local_http {
        "inline-2d"
    } else if has_3d_fx && !requires_local_http {
        "webgl-inline"
    } else {
        "3d-http-preview"
    }
    .to_string();

    Detect3dResponse {
        has_3d_fx,
        requires_local_http,
        signals,
        mode_hint,
    }
}

fn read_optional_design_loop_config(
    workspace_root: &str,
) -> Result<Option<DesignLoopFileConfig>, String> {
    let trimmed = workspace_root.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let root_path = Path::new(trimmed);
    if root_path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Workspace root contains '..' traversal component".to_string());
    }
    let cfg_path = root_path.join(".design-loop.json");
    let meta = match std::fs::symlink_metadata(&cfg_path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Failed inspecting .design-loop.json: {e}")),
    };
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err(".design-loop.json must be a regular non-symlink file".to_string());
    }
    if meta.len() > MAX_DESIGN_LOOP_CONFIG_BYTES {
        return Err(".design-loop.json exceeds 64 KiB size limit".to_string());
    }

    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let file = opts
        .open(&cfg_path)
        .map_err(|e| format!("Failed opening .design-loop.json: {e}"))?;
    let mut raw = String::new();
    file.take(MAX_DESIGN_LOOP_CONFIG_BYTES + 1)
        .read_to_string(&mut raw)
        .map_err(|e| format!("Failed reading .design-loop.json: {e}"))?;
    if raw.len() as u64 > MAX_DESIGN_LOOP_CONFIG_BYTES {
        return Err(".design-loop.json exceeded 64 KiB read limit".to_string());
    }
    let parsed: DesignLoopFileConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid JSON in .design-loop.json: {e}"))?;
    Ok(Some(parsed))
}

fn sanitize_entry_path(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if val.len() > 512 || has_unsafe_path_tokens(val) {
        return Err("entryPath contains unsafe path traversal tokens".to_string());
    }
    let normalized = if val.starts_with('/') {
        val.to_string()
    } else {
        format!("/{val}")
    };
    Ok(Some(normalized))
}

fn build_preview_url(session_id: &str) -> String {
    format!("/api/v1/live-preview/{session_id}/")
}

fn effective_daemon_port(state: &DaemonAppState, headers: &HeaderMap) -> u16 {
    if state.port > 0 {
        return state.port;
    }
    if let Some(host_hdr) = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|h| !h.is_empty() && crate::daemon_auth::is_allowed_loopback_host(h))
    {
        if let Some((_, port_str)) = host_hdr.rsplit_once(':') {
            if let Ok(port) = port_str.parse::<u16>() {
                if port > 0 {
                    return port;
                }
            }
        }
    }
    0
}

fn build_absolute_loopback_preview_url(
    state: &DaemonAppState,
    headers: &HeaderMap,
    session_id: &str,
) -> String {
    if state.port > 0 {
        return format!(
            "http://{}:{}/api/v1/live-preview/{}/",
            state.host, state.port, session_id
        );
    }
    if let Some(host_hdr) = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|h| !h.is_empty() && crate::daemon_auth::is_allowed_loopback_host(h))
    {
        return format!("http://{host_hdr}/api/v1/live-preview/{session_id}/");
    }
    format!("/api/v1/live-preview/{session_id}/")
}

/// Launches the proxied loopback URL in the user's default browser without blocking.
pub fn launch_preview_in_default_browser(url: &str) -> bool {
    if std::env::var("COWOK_DISABLE_BROWSER_LAUNCH").as_deref() == Ok("1") {
        return false;
    }
    if !url.starts_with("http://127.0.0.1:") && !url.starts_with("http://localhost:") {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = url;
        false
    }
}

fn escape_js_string_literal(raw: &str) -> String {
    serde_json::to_string(raw)
        .unwrap_or_else(|_| "\"\"".to_string())
        .replace("</", "<\\/")
        .replace("<!--", "<\\!--")
}

/// Builds the lightweight, XSS-safe React Fiber + Design Mode inspector `<script>` injected into proxied HTML.
pub fn build_react_fiber_inspector_script(session_id: &str, bridge_secret: &str) -> String {
    let sid_js = escape_js_string_literal(session_id);
    let sec_js = escape_js_string_literal(bridge_secret);
    format!(
        r#"<script data-cowok-fiber-inspector="true">
(function(){{
  var SID={sid_js};
  var SEC={sec_js};
  var hostOrigin=window.location.origin;
  var openerOrigin=hostOrigin;
  var inspectOn=false;
  var designOn=false;
  var overlay=null;
  function isLoopback(o){{
    if(!o||o==='null')return false;
    return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(o);
  }}
  function ensureOverlay(){{
    if(overlay)return overlay;
    overlay=document.createElement('div');
    overlay.setAttribute('data-cowok-inspector-overlay','1');
    overlay.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #2563eb;background:rgba(37,99,235,0.08);display:none;box-sizing:border-box;';
    (document.body||document.documentElement).appendChild(overlay);
    return overlay;
  }}
  function hideOverlay(){{if(overlay)overlay.style.display='none';}}
  function buildSelector(el){{
    if(!el||el.nodeType!==1)return '';
    if(el.id)return '#'+el.id;
    var ff=el.getAttribute('data-ff-id');
    if(ff)return '[data-ff-id="'+ff.replace(/"/g,'\\"')+'"]';
    var parts=[];
    var cur=el;
    while(cur&&cur.nodeType===1&&parts.length<4){{
      var seg=cur.tagName.toLowerCase();
      if(cur.classList&&cur.classList.length>0){{
        seg+='.'+Array.prototype.slice.call(cur.classList,0,2).join('.');
      }}
      parts.unshift(seg);
      cur=cur.parentElement;
    }}
    return parts.join(' > ');
  }}
  function summarizeProps(props){{
    if(!props||typeof props!=='object')return '';
    var out={{}};
    var keys=Object.keys(props);
    var count=0;
    for(var i=0;i<keys.length&&count<12;i++){{
      var k=keys[i];
      if(k==='children'||k==='key'||k==='ref')continue;
      var v=props[k];
      var t=typeof v;
      if(t==='string'){{out[k]=v.slice(0,120);count++;}}
      else if(t==='number'||t==='boolean'){{out[k]=v;count++;}}
    }}
    try{{return JSON.stringify(out).slice(0,950);}}catch(_){{return '';}}
  }}
  function extractFiberInfo(el){{
    var keys=Object.keys(el);
    var fiber=null;
    for(var i=0;i<keys.length;i++){{
      if(keys[i].indexOf('__reactFiber$')===0||keys[i].indexOf('__reactInternalInstance$')===0){{
        fiber=el[keys[i]];
        break;
      }}
    }}
    var componentName=el.tagName?el.tagName.toLowerCase():'element';
    var propsSummary='';
    var debugSource=null;
    var cur=fiber;
    var hops=0;
    while(cur&&hops<24){{
      if(typeof cur.type==='function'||(typeof cur.type==='object'&&cur.type!==null)){{
        componentName=cur.type.displayName||cur.type.name||componentName;
        propsSummary=summarizeProps(cur.memoizedProps);
        if(cur._debugSource){{
          debugSource={{
            fileName:String(cur._debugSource.fileName||'').slice(0,500),
            lineNumber:typeof cur._debugSource.lineNumber==='number'?cur._debugSource.lineNumber:undefined,
            columnNumber:typeof cur._debugSource.columnNumber==='number'?cur._debugSource.columnNumber:undefined
          }};
        }}
        break;
      }}
      cur=cur['return'];
      hops++;
    }}
    return {{
      type:'COWOK_REACT_FIBER_SELECT',
      sessionId:SID,
      bridgeSecret:SEC,
      componentName:String(componentName).slice(0,160),
      propsSummary:propsSummary,
      debugSource:debugSource,
      selector:buildSelector(el).slice(0,512),
      textPreview:String(el.innerText||el.textContent||'').trim().slice(0,400)
    }};
  }}
  window.addEventListener('message',function(ev){{
    if(!isLoopback(ev.origin))return;
    var d=ev.data;
    if(!d||typeof d!=='object'||d.bridgeSecret!==SEC)return;
    if(d.type==='COWOK_SET_INSPECT_MODE'){{
      if(ev.source===window.opener){{openerOrigin=ev.origin;}}
      else{{hostOrigin=ev.origin;}}
      inspectOn=Boolean(d.enabled);
      if(!inspectOn)hideOverlay();
      if(typeof d.designMode==='boolean'){{
        designOn=d.designMode;
        try{{document.designMode=designOn?'on':'off';}}catch(_){{}}
      }}
    }}
  }});
  document.addEventListener('mousemove',function(ev){{
    if(!inspectOn)return;
    var el=ev.target;
    if(!el||el.nodeType!==1||el===overlay)return;
    var r=el.getBoundingClientRect();
    var ov=ensureOverlay();
    ov.style.display='block';
    ov.style.left=r.left+'px';
    ov.style.top=r.top+'px';
    ov.style.width=r.width+'px';
    ov.style.height=r.height+'px';
  }},true);
  document.addEventListener('click',function(ev){{
    if(!inspectOn)return;
    var el=ev.target;
    if(!el||el.nodeType!==1||el===overlay)return;
    ev.preventDefault();
    ev.stopPropagation();
    var msg=extractFiberInfo(el);
    try{{
      if(window.parent&&window.parent!==window&&hostOrigin&&hostOrigin!=='null')window.parent.postMessage(msg,hostOrigin);
      if(window.opener&&openerOrigin&&openerOrigin!=='null')window.opener.postMessage(msg,openerOrigin);
    }}catch(_){{}}
  }},true);
}})();
</script>"#
    )
}

fn escape_html_attr_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '\r' | '\n' => {}
            other => out.push(other),
        }
    }
    out
}

fn find_head_open_tag_end(html_lower: &str) -> Option<usize> {
    let mut start = 0usize;
    while let Some(rel) = html_lower[start..].find("<head") {
        let tag_start = start + rel;
        let after_name = tag_start + "<head".len();
        if html_lower
            .as_bytes()
            .get(after_name)
            .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
        {
            if let Some(gt_rel) = html_lower[after_name..].find('>') {
                return Some(after_name + gt_rel + 1);
            }
            return None;
        }
        start = after_name;
    }
    None
}

pub fn inject_inspector_into_html(html: &str, session_id: &str, bridge_secret: &str) -> String {
    let lower_orig = html.to_ascii_lowercase();
    let with_base = if !lower_orig.contains("<base") {
        let escaped_sid = escape_html_attr_value(session_id);
        let base_tag = format!("<base href=\"/api/v1/live-preview/{escaped_sid}/\">");
        if let Some(head_end) = find_head_open_tag_end(&lower_orig) {
            format!("{}{base_tag}{}", &html[..head_end], &html[head_end..])
        } else {
            format!("{base_tag}{html}")
        }
    } else {
        html.to_string()
    };

    let script = build_react_fiber_inspector_script(session_id, bridge_secret);
    let lower = with_base.to_ascii_lowercase();
    if let Some(idx) = lower.rfind("</body>") {
        format!("{}{script}{}", &with_base[..idx], &with_base[idx..])
    } else if let Some(idx) = lower.rfind("</html>") {
        format!("{}{script}{}", &with_base[..idx], &with_base[idx..])
    } else {
        format!("{with_base}{script}")
    }
}

fn relax_csp_for_loopback_framing(raw_csp: &str) -> String {
    let mut parts: Vec<String> = raw_csp
        .split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty() && !d.to_ascii_lowercase().starts_with("frame-ancestors"))
        .map(str::to_string)
        .collect();
    parts.push("frame-ancestors 'self' http://127.0.0.1:* http://localhost:*".to_string());
    parts.join("; ")
}

fn is_hop_by_hop_or_blocked_proxy_header(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailers"
            | "transfer-encoding"
            | "upgrade"
            | "content-length"
            | "content-encoding"
            | "x-frame-options"
            | "content-security-policy"
            | "content-security-policy-report-only"
    )
}

async fn handle_detect_3d(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, screen_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<Detect3dRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = validate_screen_id(&screen_id, &request_id) {
        return resp;
    }
    if let Err(resp) =
        resolve_project_tenant_and_root(&state, &project_id, &headers, verified, &request_id)
    {
        return resp;
    }
    if req.html.len() > MAX_HTML_PAYLOAD_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "HTML payload exceeds 2 MB limit",
            Some("html"),
            request_id,
        );
    }
    Json(detect_3d_and_runtime(&req.html, &req.files)).into_response()
}

async fn handle_start_live_preview(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, screen_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<StartLivePreviewRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    let clean_screen_id = match validate_screen_id(&screen_id, &request_id) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    let (tenant_id, workspace_root) =
        match resolve_project_tenant_and_root(&state, &project_id, &headers, verified, &request_id)
        {
            Ok(pair) => pair,
            Err(resp) => return resp,
        };

    let loop_cfg = match read_optional_design_loop_config(&workspace_root) {
        Ok(cfg) => cfg,
        Err(err_msg) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_DESIGN_LOOP_CONFIG",
                err_msg,
                Some("workspaceRoot"),
                request_id,
            );
        }
    };

    let html_opt = req
        .html
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(ref h) = html_opt {
        if h.len() > MAX_HTML_PAYLOAD_BYTES {
            return err_resp(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "HTML payload exceeds 2 MB limit",
                Some("html"),
                request_id,
            );
        }
    }

    let req_ext_url = req
        .external_target_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let cfg_ext_url = loop_cfg.as_ref().and_then(|cfg| {
        cfg.external_target_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| cfg.port.map(|p| format!("http://127.0.0.1:{p}")))
    });

    let chosen_ext_url = req_ext_url.or_else(|| {
        if html_opt.is_none() {
            cfg_ext_url
        } else {
            None
        }
    });

    if html_opt.is_none() && chosen_ext_url.is_none() {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "MISSING_PREVIEW_TARGET",
            "Either html or externalTargetUrl (or .design-loop.json target) must be provided",
            None,
            request_id,
        );
    }

    let daemon_port = effective_daemon_port(&state, &headers);
    let validated_ext_url = match chosen_ext_url {
        Some(ref raw_url) => match validate_loopback_preview_url(raw_url, daemon_port) {
            Ok(parsed) => Some(parsed.to_string()),
            Err(reason) => {
                return err_resp(
                    StatusCode::BAD_REQUEST,
                    "SSRF_TARGET_REJECTED",
                    reason,
                    Some("externalTargetUrl"),
                    request_id,
                );
            }
        },
        None => None,
    };

    let raw_entry = req
        .entry_path
        .as_deref()
        .or_else(|| loop_cfg.as_ref().and_then(|c| c.entry_path.as_deref()));
    let entry_path = match sanitize_entry_path(raw_entry) {
        Ok(p) => p,
        Err(reason) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_ENTRY_PATH",
                reason,
                Some("entryPath"),
                request_id,
            );
        }
    };

    let has_3d_fx = html_opt
        .as_deref()
        .map(|h| detect_3d_and_runtime(h, &[]).has_3d_fx)
        .unwrap_or(true);

    let now_ms = Utc::now().timestamp_millis();
    let session = state
        .live_preview_sessions
        .upsert_for_screen(
            project_id.trim(),
            &clean_screen_id,
            &tenant_id,
            html_opt,
            validated_ext_url.clone(),
            entry_path,
            has_3d_fx,
            now_ms,
        )
        .await;

    let preview_url = build_preview_url(&session.session_id);
    let launched_in_browser = if req.open_in_browser.unwrap_or(false) {
        let abs_url = build_absolute_loopback_preview_url(&state, &headers, &session.session_id);
        launch_preview_in_default_browser(&abs_url)
    } else {
        false
    };

    Json(StartLivePreviewResponse {
        session_id: session.session_id,
        preview_url,
        external_target_url: validated_ext_url,
        bridge_secret: session.bridge_secret,
        has_3d_fx: session.has_3d_fx,
        launched_in_browser,
        expires_at_ms: session.expires_at_ms,
    })
    .into_response()
}

async fn handle_stop_live_preview(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, screen_id)): AxumPath<(String, String)>,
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
    let clean_screen_id = match validate_screen_id(&screen_id, &request_id) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    if let Err(resp) =
        resolve_project_tenant_and_root(&state, &project_id, &headers, verified, &request_id)
    {
        return resp;
    }

    let removed_id = state
        .live_preview_sessions
        .stop_for_screen(project_id.trim(), &clean_screen_id)
        .await;

    Json(StopLivePreviewResponse {
        stopped: removed_id.is_some(),
        session_id: removed_id,
    })
    .into_response()
}

async fn handle_get_live_preview_root(
    State(state): State<DaemonAppState>,
    AxumPath(session_id): AxumPath<String>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    serve_live_preview_inner(state, session_id, None, headers, uri).await
}

async fn handle_get_live_preview_subpath(
    State(state): State<DaemonAppState>,
    AxumPath((session_id, subpath)): AxumPath<(String, String)>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    serve_live_preview_inner(state, session_id, Some(subpath), headers, uri).await
}

async fn serve_live_preview_inner(
    state: DaemonAppState,
    session_id: String,
    subpath: Option<String>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let request_id = extract_request_id(&headers);
    let sid = session_id.trim();
    if sid.is_empty()
        || sid.len() > 64
        || !sid
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "INVALID_SESSION_ID",
            "Malformed live preview sessionId",
            Some("sessionId"),
            request_id,
        );
    }

    if let Some(ref sub) = subpath {
        if has_unsafe_path_tokens(sub) {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "PATH_TRAVERSAL_DENIED",
                "Path traversal tokens are forbidden in live preview path",
                Some("path"),
                request_id,
            );
        }
    }

    let now_ms = Utc::now().timestamp_millis();
    let Some(session) = state.live_preview_sessions.get_and_touch(sid, now_ms).await else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "LIVE_PREVIEW_SESSION_NOT_FOUND",
            "Live preview session not found or expired",
            Some("sessionId"),
            request_id,
        );
    };

    if let Some(ref base_url_str) = session.external_target_url {
        let daemon_port = effective_daemon_port(&state, &headers);
        let mut target_url = match validate_loopback_preview_url(base_url_str, daemon_port) {
            Ok(u) => u,
            Err(reason) => {
                return err_resp(
                    StatusCode::FORBIDDEN,
                    "SSRF_TARGET_REJECTED",
                    reason,
                    None,
                    request_id,
                );
            }
        };

        if let Some(ref sub) = subpath {
            let clean_sub = sub.trim_start_matches('/');
            if !clean_sub.is_empty() {
                target_url.set_path(&format!("/{clean_sub}"));
            }
        } else if let Some(ref entry) = session.entry_path {
            target_url.set_path(entry);
        }
        if let Some(q) = uri.query() {
            target_url.set_query(Some(q));
        }

        let client = match reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "PROXY_CLIENT_ERROR",
                    format!("Failed building HTTP client: {e}"),
                    None,
                    request_id,
                );
            }
        };

        let upstream_resp = match client
            .get(target_url)
            .header(reqwest::header::ACCEPT_ENCODING, "identity")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return err_resp(
                    StatusCode::BAD_GATEWAY,
                    "UPSTREAM_UNREACHABLE",
                    format!("Upstream localhost server unreachable: {e}"),
                    None,
                    request_id,
                );
            }
        };

        let status = StatusCode::from_u16(upstream_resp.status().as_u16())
            .unwrap_or(StatusCode::BAD_GATEWAY);
        let content_type = upstream_resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let is_html = content_type.to_ascii_lowercase().contains("text/html");
        let existing_csp = upstream_resp
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        let mut resp_headers = HeaderMap::new();
        for (name, val) in upstream_resp.headers() {
            let name_lower = name.as_str().to_ascii_lowercase();
            if is_hop_by_hop_or_blocked_proxy_header(&name_lower) {
                continue;
            }
            if let (Ok(hn), Ok(hv)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(val.as_bytes()),
            ) {
                resp_headers.insert(hn, hv);
            }
        }

        let relaxed_csp = match existing_csp {
            Some(ref csp) => relax_csp_for_loopback_framing(csp),
            None => "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*".to_string(),
        };
        if let Ok(csp_val) = HeaderValue::from_str(&relaxed_csp) {
            resp_headers.insert(HeaderName::from_static("content-security-policy"), csp_val);
        }

        resp_headers.remove(header::ACCESS_CONTROL_ALLOW_ORIGIN);
        resp_headers.remove(header::ACCESS_CONTROL_ALLOW_CREDENTIALS);

        let bytes = match upstream_resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                return err_resp(
                    StatusCode::BAD_GATEWAY,
                    "UPSTREAM_READ_FAILED",
                    format!("Failed reading upstream response body: {e}"),
                    None,
                    request_id,
                );
            }
        };

        let final_body = if is_html && bytes.len() <= MAX_PROXY_HTML_INJECT_BYTES {
            let raw_html = String::from_utf8_lossy(&bytes);
            let injected =
                inject_inspector_into_html(&raw_html, &session.session_id, &session.bridge_secret);
            Bytes::from(injected.into_bytes())
        } else {
            bytes
        };

        let mut response = (status, final_body).into_response();
        *response.headers_mut() = resp_headers;
        apply_null_origin_cors_headers(&headers, response.headers_mut());
        return response;
    }

    if let Some(ref sub) = subpath {
        let trimmed_sub = sub.trim_matches('/');
        if !trimmed_sub.is_empty() && trimmed_sub != "index.html" {
            return err_resp(
                StatusCode::NOT_FOUND,
                "ASSET_NOT_FOUND",
                "Inline HTML live preview does not contain external subpaths",
                Some("path"),
                request_id,
            );
        }
    }

    let raw_html = session.html.unwrap_or_default();
    let injected =
        inject_inspector_into_html(&raw_html, &session.session_id, &session.bridge_secret);
    let mut response = (StatusCode::OK, injected).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response.headers_mut().insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static("frame-ancestors 'self' http://127.0.0.1:* http://localhost:*"),
    );
    apply_null_origin_cors_headers(&headers, response.headers_mut());
    response
}

fn apply_null_origin_cors_headers(req_headers: &HeaderMap, resp_headers: &mut HeaderMap) {
    let is_null_origin = req_headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|origin| origin.trim().eq_ignore_ascii_case("null"));
    if is_null_origin {
        resp_headers.insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("null"),
        );
        resp_headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    }
}

const MAX_PNG_IDAT_BYTES: usize = 32 * 1024 * 1024;
const MAX_PNG_RAW_BYTES: usize = 64 * 1024 * 1024;
const MAX_CHROME_STDERR_BYTES: u64 = 256 * 1024;

fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let a = i32::from(a);
    let b = i32::from(b);
    let c = i32::from(c);
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a as u8
    } else if pb <= pc {
        b as u8
    } else {
        c as u8
    }
}

/// Decodes a non-interlaced PNG into raw unfiltered scanline pixel bytes
/// using `presentation_cms::chart_normalizer::inflate_zlib_bounded`.
pub fn decode_png_pixels(png_bytes: &[u8]) -> Result<Vec<u8>, String> {
    const PNG_SIG: &[u8; 8] = &[137, 80, 78, 71, 13, 10, 26, 10];
    if !png_bytes.starts_with(PNG_SIG) {
        return Err("Invalid PNG signature".to_string());
    }

    let mut pos = 8usize;
    let mut ihdr: Option<(usize, usize, u8, u8)> = None;
    let mut idat = Vec::new();

    while pos + 12 <= png_bytes.len() {
        let len = u32::from_be_bytes([
            png_bytes[pos],
            png_bytes[pos + 1],
            png_bytes[pos + 2],
            png_bytes[pos + 3],
        ]) as usize;
        let chunk_type = &png_bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start
            .checked_add(len)
            .ok_or_else(|| "PNG chunk length overflow".to_string())?;
        if data_end + 4 > png_bytes.len() {
            return Err("Truncated PNG chunk".to_string());
        }
        let chunk_data = &png_bytes[data_start..data_end];

        match chunk_type {
            b"IHDR" => {
                if chunk_data.len() < 13 {
                    return Err("Invalid PNG IHDR chunk length".to_string());
                }
                let width = u32::from_be_bytes([
                    chunk_data[0],
                    chunk_data[1],
                    chunk_data[2],
                    chunk_data[3],
                ]) as usize;
                let height = u32::from_be_bytes([
                    chunk_data[4],
                    chunk_data[5],
                    chunk_data[6],
                    chunk_data[7],
                ]) as usize;
                let bit_depth = chunk_data[8];
                let color_type = chunk_data[9];
                let compression = chunk_data[10];
                let filter = chunk_data[11];
                let interlace = chunk_data[12];
                if width == 0 || height == 0 || width > 16_384 || height > 16_384 {
                    return Err("Unsupported PNG dimensions".to_string());
                }
                if compression != 0 || filter != 0 || interlace != 0 {
                    return Err("Unsupported PNG compression/filter/interlace mode".to_string());
                }
                if !matches!(bit_depth, 1 | 2 | 4 | 8 | 16) {
                    return Err("Unsupported PNG bit depth".to_string());
                }
                ihdr = Some((width, height, bit_depth, color_type));
            }
            b"IDAT" => {
                if idat.len().saturating_add(chunk_data.len()) > MAX_PNG_IDAT_BYTES {
                    return Err("PNG IDAT payload exceeds safety limit".to_string());
                }
                idat.extend_from_slice(chunk_data);
            }
            b"IEND" => break,
            _ => {}
        }
        pos = data_end + 4;
    }

    let (width, height, bit_depth, color_type) =
        ihdr.ok_or_else(|| "PNG missing IHDR chunk".to_string())?;
    if idat.is_empty() {
        return Err("PNG missing IDAT chunk".to_string());
    }

    let channels = match color_type {
        0 => 1usize,
        2 => 3usize,
        3 => 1usize,
        4 => 2usize,
        6 => 4usize,
        _ => return Err(format!("Unsupported PNG color type {color_type}")),
    };
    let bits_per_pixel = channels * usize::from(bit_depth);
    let bpp = bits_per_pixel.div_ceil(8).max(1);
    let row_bytes = width
        .checked_mul(bits_per_pixel)
        .ok_or_else(|| "PNG row width overflow".to_string())?
        .div_ceil(8);
    let stride = row_bytes
        .checked_add(1)
        .ok_or_else(|| "PNG stride overflow".to_string())?;
    let expected_raw = stride
        .checked_mul(height)
        .ok_or_else(|| "PNG buffer size overflow".to_string())?;
    if expected_raw > MAX_PNG_RAW_BYTES {
        return Err("Decoded PNG exceeds safety limit".to_string());
    }

    let raw = presentation_cms::chart_normalizer::inflate_zlib_bounded(&idat, expected_raw)?;
    if raw.len() < expected_raw {
        return Err("Truncated decompressed PNG scanlines".to_string());
    }

    let mut pixels = vec![0u8; row_bytes * height];
    for y in 0..height {
        let src_row = &raw[y * stride..y * stride + stride];
        let filter_type = src_row[0];
        let src = &src_row[1..];
        let (prev_all, cur_and_rest) = pixels.split_at_mut(y * row_bytes);
        let cur = &mut cur_and_rest[..row_bytes];
        let prev: &[u8] = if y > 0 {
            &prev_all[(y - 1) * row_bytes..y * row_bytes]
        } else {
            &[]
        };

        for i in 0..row_bytes {
            let a = if i >= bpp { cur[i - bpp] } else { 0 };
            let b = if y > 0 { prev[i] } else { 0 };
            let c = if y > 0 && i >= bpp { prev[i - bpp] } else { 0 };
            cur[i] = match filter_type {
                0 => src[i],
                1 => src[i].wrapping_add(a),
                2 => src[i].wrapping_add(b),
                3 => src[i].wrapping_add(((u16::from(a) + u16::from(b)) / 2) as u8),
                4 => src[i].wrapping_add(paeth_predictor(a, b, c)),
                _ => return Err(format!("Invalid PNG scanline filter type {filter_type}")),
            };
        }
    }

    Ok(pixels)
}

fn compute_shannon_entropy_over_bytes(bytes: &[u8]) -> f64 {
    if bytes.is_empty() {
        return 0.0;
    }
    let mut counts = [0usize; 256];
    for &b in bytes {
        counts[b as usize] += 1;
    }
    let total = bytes.len() as f64;
    let mut entropy = 0.0f64;
    for count in counts {
        if count > 0 {
            let p = (count as f64) / total;
            entropy -= p * p.log2();
        }
    }
    entropy
}

fn compute_png_shannon_entropy(bytes: &[u8]) -> f64 {
    match decode_png_pixels(bytes) {
        Ok(pixels) => compute_shannon_entropy_over_bytes(&pixels),
        Err(_) => compute_shannon_entropy_over_bytes(bytes),
    }
}

fn compute_byte_delta(a: &[u8], b: &[u8]) -> f64 {
    if a == b {
        return 0.0;
    }
    let min_len = a.len().min(b.len());
    let max_len = a.len().max(b.len());
    let diff_shared = a[..min_len]
        .iter()
        .zip(b[..min_len].iter())
        .filter(|(x, y)| x != y)
        .count();
    (diff_shared + (max_len - min_len)) as f64
}

fn compute_png_pixel_delta(a: &[u8], b: &[u8]) -> f64 {
    match (decode_png_pixels(a), decode_png_pixels(b)) {
        (Ok(pa), Ok(pb)) => compute_byte_delta(&pa, &pb),
        _ => compute_byte_delta(a, b),
    }
}

pub fn extract_chromium_console_errors(stderr_text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for raw_line in stderr_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.contains("ERROR:CONSOLE")
            || line.contains("Uncaught")
            || line.contains("ReferenceError")
            || line.contains("TypeError")
        {
            let truncated: String = line.chars().take(512).collect();
            if !out.contains(&truncated) {
                out.push(truncated);
                if out.len() >= 50 {
                    break;
                }
            }
        }
    }
    out
}

fn capture_live_screenshot_with_chromium(
    chrome_bin: &str,
    target_url: &str,
    width: u32,
    height: u32,
    virtual_time_budget_ms: Option<u64>,
) -> Result<(Vec<u8>, Vec<String>), String> {
    let scratch_dir =
        std::env::temp_dir().join(format!("cowok-live-verify-{}", Uuid::new_v4().simple()));
    let profile_dir = scratch_dir.join("profile");
    let shot_path = scratch_dir.join("shot.png");
    let stderr_path = scratch_dir.join("chrome_stderr.log");
    std::fs::create_dir_all(&profile_dir)
        .map_err(|e| format!("Failed creating verify temp dir: {e}"))?;

    let win_arg = format!("--window-size={},{}", width.max(240), height.max(240));
    let shot_arg = format!("--screenshot={}", shot_path.to_string_lossy());
    let prof_arg = format!("--user-data-dir={}", profile_dir.to_string_lossy());

    let mut cmd = Command::new(chrome_bin);
    cmd.args([
        "--headless=new",
        "--no-sandbox",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-background-timer-throttling",
        "--disable-extensions",
        "--hide-scrollbars",
        "--mute-audio",
        "--enable-logging=stderr",
        "--v=0",
        "--enable-webgl",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost",
        &win_arg,
        &shot_arg,
        &prof_arg,
    ]);
    if let Some(budget) = virtual_time_budget_ms {
        cmd.arg(format!("--virtual-time-budget={budget}"));
    }
    cmd.arg(target_url);
    let stderr_stdio = match OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&stderr_path)
    {
        Ok(f) => Stdio::from(f),
        Err(_) => Stdio::null(),
    };
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(stderr_stdio);

    let reaper = ChildProcessReaper::new();
    let (mut child, handle) = reaper
        .spawn_managed_child(cmd, "live-verify-chromium")
        .map_err(|e| {
            let _ = std::fs::remove_dir_all(&scratch_dir);
            format!("Failed spawning headless Chromium '{chrome_bin}': {e}")
        })?;

    let deadline = Instant::now() + MAX_VERIFY_CHROME_TIMEOUT;
    let status_res = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Ok(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = ChildProcessReaper::terminate_pgid_safe(
                        handle.pid,
                        handle.pgid,
                        &handle.start_time,
                    );
                    let _ = child.wait();
                    break Err("Headless Chromium live verification timed out".to_string());
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => break Err(format!("Failed waiting for headless Chromium: {e}")),
        }
    };
    reaper.unregister_child(handle.pid);

    let console_errors = OpenOptions::new()
        .read(true)
        .open(&stderr_path)
        .ok()
        .and_then(|f| {
            let mut buf = String::new();
            f.take(MAX_CHROME_STDERR_BYTES)
                .read_to_string(&mut buf)
                .ok()
                .map(|_| buf)
        })
        .map(|s| extract_chromium_console_errors(&s))
        .unwrap_or_default();

    let res = match status_res {
        Ok(st) if st.success() && shot_path.is_file() => std::fs::read(&shot_path)
            .map(|bytes| (bytes, console_errors))
            .map_err(|e| format!("Failed reading screenshot PNG: {e}")),
        Ok(st) => Err(format!(
            "Headless Chromium exited with {st} without writing screenshot"
        )),
        Err(msg) => Err(msg),
    };
    let _ = std::fs::remove_dir_all(&scratch_dir);
    res
}

async fn spawn_ephemeral_html_server(
    html: String,
) -> Result<(String, tokio::sync::oneshot::Sender<()>), String> {
    let mut bound = None;
    for _ in 0..8 {
        let candidate = bind_zero_collision_listener(None)
            .map_err(|e| format!("Bind ephemeral failed: {e}"))?;
        if !PROHIBITED_LIVE_PREVIEW_PORTS.contains(&candidate.port()) {
            bound = Some(candidate);
            break;
        }
    }
    let listener_wrap = bound
        .ok_or_else(|| "Unable to allocate ephemeral non-prohibited loopback port".to_string())?;
    let port = listener_wrap.port();
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let tokio_listener = listener_wrap
        .into_tokio_listener()
        .map_err(|e| format!("Tokio listener conversion failed: {e}"))?;

    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let app = Router::new()
        .route(
            "/",
            get(move || {
                let body = html.clone();
                async move {
                    let mut resp = (StatusCode::OK, body).into_response();
                    resp.headers_mut().insert(
                        header::CONTENT_TYPE,
                        HeaderValue::from_static("text/html; charset=utf-8"),
                    );
                    resp
                }
            }),
        )
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }));

    tokio::spawn(async move {
        let _ = axum::serve(tokio_listener, app)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    Ok((format!("http://{addr}/"), shutdown_tx))
}

/// Core live verification routine using `discover_local_chromium_binary()` + `PooledCdpEvaluator`.
pub async fn verify_live_with_chromium_bin(
    chrome_bin_opt: Option<String>,
    daemon_port: u16,
    preview_url: String,
    html_opt: Option<String>,
    has_3d_fx: bool,
    viewport_width: u32,
    viewport_height: u32,
) -> VerifyLiveResponse {
    let allow_own = parse_own_live_preview_session_id(&preview_url, daemon_port).is_some();
    verify_live_with_chromium_bin_inner(
        chrome_bin_opt,
        daemon_port,
        preview_url,
        html_opt,
        has_3d_fx,
        viewport_width,
        viewport_height,
        allow_own,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn verify_live_with_chromium_bin_inner(
    chrome_bin_opt: Option<String>,
    daemon_port: u16,
    preview_url: String,
    html_opt: Option<String>,
    has_3d_fx: bool,
    viewport_width: u32,
    viewport_height: u32,
    allow_own_live_preview_session: bool,
) -> VerifyLiveResponse {
    let Some(chrome_bin) = chrome_bin_opt.filter(|p| Path::new(p.trim()).exists()) else {
        return VerifyLiveResponse {
            status: "BROWSER_BINARY_MISSING".to_string(),
            preview_url,
            has_3d_fx,
            shannon_entropy: 0.0,
            idle_pixel_delta: 0.0,
            overflow_x: 0.0,
            console_error_count: 0,
            console_errors: Vec::new(),
            button_checks_total: 0,
            button_checks_passed: 0,
            poster_png_data_url: None,
            message: "No local Chromium or Google Chrome binary found; install Chrome or set COWOK_CHROMIUM_BIN for live verification.".to_string(),
        };
    };

    let evaluator = shared_cdp_evaluator();
    let cdp_allowed = if evaluator.has_browser_binary() {
        evaluator.can_attempt_cdp()
    } else {
        !evaluator.breaker_status().is_open
    };
    if !cdp_allowed {
        let msg = if evaluator.breaker_status().is_open {
            "Chromium CDP circuit breaker is open; skipping live verification until cooldown elapses."
                .to_string()
        } else {
            "Chromium CDP evaluator unavailable; skipping live verification.".to_string()
        };
        return VerifyLiveResponse {
            status: "FAIL".to_string(),
            preview_url,
            has_3d_fx,
            shannon_entropy: 0.0,
            idle_pixel_delta: 0.0,
            overflow_x: 0.0,
            console_error_count: 1,
            console_errors: vec![msg.clone()],
            button_checks_total: 0,
            button_checks_passed: 0,
            poster_png_data_url: None,
            message: msg,
        };
    }

    let mut ephemeral_shutdown: Option<tokio::sync::oneshot::Sender<()>> = None;
    let is_valid_external = preview_url.starts_with("http://")
        && validate_loopback_preview_url(&preview_url, daemon_port).is_ok();
    let is_valid_own = allow_own_live_preview_session
        && preview_url.starts_with("http://")
        && parse_own_live_preview_session_id(&preview_url, daemon_port).is_some();

    let effective_url = if is_valid_external || is_valid_own {
        preview_url.clone()
    } else if let Some(ref html) = html_opt {
        match spawn_ephemeral_html_server(html.clone()).await {
            Ok((ephemeral_url, tx)) => {
                ephemeral_shutdown = Some(tx);
                ephemeral_url
            }
            Err(err) => {
                return VerifyLiveResponse {
                    status: "FAIL".to_string(),
                    preview_url,
                    has_3d_fx,
                    shannon_entropy: 0.0,
                    idle_pixel_delta: 0.0,
                    overflow_x: 0.0,
                    console_error_count: 1,
                    console_errors: vec![err.clone()],
                    button_checks_total: 0,
                    button_checks_passed: 0,
                    poster_png_data_url: None,
                    message: err,
                };
            }
        }
    } else {
        return VerifyLiveResponse {
            status: "FAIL".to_string(),
            preview_url,
            has_3d_fx,
            shannon_entropy: 0.0,
            idle_pixel_delta: 0.0,
            overflow_x: 0.0,
            console_error_count: 1,
            console_errors: vec![
                "No live preview URL or HTML provided for verification".to_string()
            ],
            button_checks_total: 0,
            button_checks_passed: 0,
            poster_png_data_url: None,
            message: "No live preview URL or HTML provided for verification".to_string(),
        };
    };

    let resolved_html = if let Some(h) = html_opt {
        Some(h)
    } else if let Ok(client) = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
    {
        match client.get(&effective_url).send().await {
            Ok(r) if r.status().is_success() => r.text().await.ok(),
            _ => None,
        }
    } else {
        None
    };

    let chrome_for_shot = chrome_bin.clone();
    let url_for_shot = effective_url.clone();
    let html_for_dom = resolved_html.unwrap_or_default();

    let blocking_result = tokio::task::spawn_blocking(move || {
        let _permit = evaluator.acquire_permit();
        let mut console_errors: Vec<String> = Vec::new();
        let png1 = match capture_live_screenshot_with_chromium(
            &chrome_for_shot,
            &url_for_shot,
            viewport_width,
            viewport_height,
            Some(250),
        ) {
            Ok((bytes, shot_errs)) => {
                evaluator.record_worker_healthy();
                for e in shot_errs {
                    if !console_errors.contains(&e) {
                        console_errors.push(e);
                    }
                }
                Some(bytes)
            }
            Err(err) => {
                evaluator.record_worker_crash(&err);
                console_errors.push(err);
                None
            }
        };

        let idle_pixel_delta = if has_3d_fx {
            if let Some(ref first) = png1 {
                match capture_live_screenshot_with_chromium(
                    &chrome_for_shot,
                    &url_for_shot,
                    viewport_width,
                    viewport_height,
                    Some(650),
                ) {
                    Ok((second, shot2_errs)) => {
                        for e in shot2_errs {
                            if !console_errors.contains(&e) {
                                console_errors.push(e);
                            }
                        }
                        compute_png_pixel_delta(first, &second)
                    }
                    Err(_) => 0.0,
                }
            } else {
                0.0
            }
        } else {
            0.0
        };

        let mut overflow_x = 0.0f64;
        let mut button_checks_total = 0usize;
        let mut button_checks_passed = 0usize;

        if !html_for_dom.trim().is_empty() {
            if let Ok(nodes) =
                capture_dom_geometry_with_chromium(&chrome_for_shot, &html_for_dom, viewport_width)
            {
                for node in &nodes {
                    if node.scroll_width > node.client_width {
                        overflow_x = overflow_x.max(node.scroll_width - node.client_width);
                    }
                }
            }
            if has_interactive_controls_in_html(&html_for_dom) {
                match BoundedDomExecutionProbe::run_with_chromium(
                    &chrome_for_shot,
                    &html_for_dom,
                    false,
                ) {
                    Ok(probe) => {
                        button_checks_total = probe.controls_probed;
                        let dead_count = probe
                            .defects
                            .iter()
                            .filter(|d| {
                                matches!(
                                    d.code,
                                    html_forge::visual_qc::InteractiveControlDefectCode::DeadInteractiveControl
                                )
                            })
                            .count();
                        button_checks_passed = button_checks_total.saturating_sub(dead_count);
                        if probe.probe_status == DomProbeStatus::FailedDeadControl {
                            for d in &probe.defects {
                                console_errors.push(format!("{}: {}", d.selector, d.remediation_hint));
                            }
                        }
                    }
                    Err(e) => {
                        console_errors.push(e);
                    }
                }
            }
        }

        (
            png1,
            idle_pixel_delta,
            overflow_x,
            console_errors,
            button_checks_total,
            button_checks_passed,
        )
    })
    .await;

    if let Some(tx) = ephemeral_shutdown {
        let _ = tx.send(());
    }

    match blocking_result {
        Ok((
            png_opt,
            idle_pixel_delta,
            overflow_x,
            console_errors,
            button_checks_total,
            button_checks_passed,
        )) => {
            let (shannon_entropy, poster_png_data_url) = match png_opt {
                Some(ref bytes) => (
                    compute_png_shannon_entropy(bytes),
                    Some(format!("data:image/png;base64,{}", B64_STD.encode(bytes))),
                ),
                None => (0.0, None),
            };
            let console_error_count = console_errors.len();
            let passed = poster_png_data_url.is_some()
                && console_error_count == 0
                && overflow_x <= 2.0
                && button_checks_passed == button_checks_total;
            let status = if passed { "PASS" } else { "FAIL" }.to_string();
            let message = if passed {
                format!(
                    "Live headless Chrome verification passed (entropy {:.2}, {}/{} buttons)",
                    shannon_entropy, button_checks_passed, button_checks_total
                )
            } else {
                format!(
                    "Live headless Chrome verification failed ({} console/probe error(s), overflowX={:.1})",
                    console_error_count, overflow_x
                )
            };
            VerifyLiveResponse {
                status,
                preview_url: if preview_url.is_empty() {
                    effective_url
                } else {
                    preview_url
                },
                has_3d_fx,
                shannon_entropy,
                idle_pixel_delta,
                overflow_x,
                console_error_count,
                console_errors,
                button_checks_total,
                button_checks_passed,
                poster_png_data_url,
                message,
            }
        }
        Err(join_err) => VerifyLiveResponse {
            status: "FAIL".to_string(),
            preview_url,
            has_3d_fx,
            shannon_entropy: 0.0,
            idle_pixel_delta: 0.0,
            overflow_x: 0.0,
            console_error_count: 1,
            console_errors: vec![format!("Verification worker panicked: {join_err}")],
            button_checks_total: 0,
            button_checks_passed: 0,
            poster_png_data_url: None,
            message: "Live verification worker failed".to_string(),
        },
    }
}

async fn handle_verify_live(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, screen_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<VerifyLiveRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    let clean_screen_id = match validate_screen_id(&screen_id, &request_id) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    if let Err(resp) =
        resolve_project_tenant_and_root(&state, &project_id, &headers, verified, &request_id)
    {
        return resp;
    }

    if let Some(ref html) = req.html {
        if html.len() > MAX_HTML_PAYLOAD_BYTES {
            return err_resp(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "HTML payload exceeds 2 MB limit",
                Some("html"),
                request_id,
            );
        }
    }

    let requested_url = req
        .preview_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let daemon_port = effective_daemon_port(&state, &headers);
    let now_ms = Utc::now().timestamp_millis();
    let own_sid = requested_url
        .as_deref()
        .and_then(|raw_url| parse_own_live_preview_session_id(raw_url, daemon_port));

    if let Some(ref raw_url) = requested_url {
        if own_sid.is_none() {
            if let Err(reason) = validate_loopback_preview_url(raw_url, daemon_port) {
                return err_resp(
                    StatusCode::BAD_REQUEST,
                    "SSRF_TARGET_REJECTED",
                    reason,
                    Some("previewUrl"),
                    request_id,
                );
            }
        }
    }

    let active_session = if let Some(ref sid) = own_sid {
        let Some(sess) = state
            .live_preview_sessions
            .get_and_touch(sid, now_ms)
            .await
            .filter(|s| s.project_id == project_id.trim())
        else {
            return err_resp(
                StatusCode::NOT_FOUND,
                "LIVE_PREVIEW_SESSION_NOT_FOUND",
                "Live preview session not found or expired",
                Some("previewUrl"),
                request_id,
            );
        };
        Some(sess)
    } else {
        state
            .live_preview_sessions
            .find_for_screen(project_id.trim(), &clean_screen_id, now_ms)
            .await
    };

    let is_external_session = active_session
        .as_ref()
        .is_some_and(|s| s.external_target_url.is_some());
    let html_opt = if is_external_session {
        None
    } else {
        req.html
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| active_session.as_ref().and_then(|s| s.html.clone()))
    };

    let display_preview_url = requested_url
        .clone()
        .or_else(|| {
            active_session
                .as_ref()
                .map(|s| build_preview_url(&s.session_id))
        })
        .unwrap_or_default();

    let (verify_target_url, allow_own_live_preview_session) = if let Some(ref sid) = own_sid {
        let sess = active_session.as_ref().expect("own_sid verified above");
        if let Some(ref ext_url_str) = sess.external_target_url {
            let mut target_url = match validate_loopback_preview_url(ext_url_str, daemon_port) {
                Ok(u) => u,
                Err(reason) => {
                    return err_resp(
                        StatusCode::BAD_REQUEST,
                        "SSRF_TARGET_REJECTED",
                        reason,
                        Some("previewUrl"),
                        request_id,
                    );
                }
            };
            if let Some(sub) = requested_url
                .as_deref()
                .and_then(|u| extract_own_live_preview_subpath(u, sid))
            {
                target_url.set_path(&sub);
            } else if let Some(ref entry) = sess.entry_path {
                target_url.set_path(entry);
            }
            (target_url.to_string(), false)
        } else if html_opt.is_some() {
            // Serve inline HTML via ephemeral loopback server cleanly without colliding on daemon port.
            (String::new(), true)
        } else {
            (
                build_absolute_loopback_preview_url(&state, &headers, sid),
                true,
            )
        }
    } else if let Some(ref raw_url) = requested_url {
        (raw_url.clone(), false)
    } else if html_opt.is_some() {
        (String::new(), false)
    } else if let Some(ref sess) = active_session {
        if let Some(ref ext_url_str) = sess.external_target_url {
            let mut target_url = match validate_loopback_preview_url(ext_url_str, daemon_port) {
                Ok(u) => u,
                Err(reason) => {
                    return err_resp(
                        StatusCode::BAD_REQUEST,
                        "SSRF_TARGET_REJECTED",
                        reason,
                        Some("previewUrl"),
                        request_id,
                    );
                }
            };
            if let Some(ref entry) = sess.entry_path {
                target_url.set_path(entry);
            }
            (target_url.to_string(), false)
        } else {
            (String::new(), false)
        }
    } else {
        (String::new(), false)
    };

    if verify_target_url.trim().is_empty()
        && html_opt.as_deref().is_none_or(|h| h.trim().is_empty())
    {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "MISSING_VERIFY_TARGET",
            "Either html or previewUrl (or an active live preview session) is required for live verification",
            None,
            request_id,
        );
    }

    let has_3d_fx = html_opt
        .as_deref()
        .map(|h| detect_3d_and_runtime(h, &[]).has_3d_fx)
        .unwrap_or_else(|| active_session.as_ref().is_some_and(|s| s.has_3d_fx));

    let vw = req.viewport_width.unwrap_or(1280).clamp(240, 3840);
    let vh = req.viewport_height.unwrap_or(720).clamp(240, 2160);

    let result = verify_live_with_chromium_bin_inner(
        discover_local_chromium_binary(),
        daemon_port,
        verify_target_url,
        html_opt,
        has_3d_fx,
        vw,
        vh,
        allow_own_live_preview_session,
    )
    .await;
    verify_live_result_to_response(result, display_preview_url, request_id)
}

fn verify_live_result_to_response(
    mut result: VerifyLiveResponse,
    display_preview_url: String,
    request_id: String,
) -> Response {
    if result.status == "FAIL"
        && (result.poster_png_data_url.is_none()
            || result.message == "Live verification worker failed"
            || result.message.starts_with("Chromium CDP ")
            || result
                .message
                .starts_with("Failed spawning ephemeral loopback HTML server"))
    {
        return err_resp(
            StatusCode::SERVICE_UNAVAILABLE,
            "LIVE_VERIFY_UNAVAILABLE",
            result.message,
            None,
            request_id,
        );
    }
    if !display_preview_url.is_empty() {
        result.preview_url = display_preview_url;
    }

    Json(result).into_response()
}

/// Project-scoped live-preview and 3D detection routes (mounted behind `legacy_project_auth_middleware`).
pub fn live_preview_project_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/projects/:id/screens/:screenId/detect-3d",
            post(handle_detect_3d),
        )
        .route(
            "/api/v1/projects/:id/screens/:screenId/live-preview/start",
            post(handle_start_live_preview),
        )
        .route(
            "/api/v1/projects/:id/screens/:screenId/live-preview/stop",
            delete(handle_stop_live_preview),
        )
        .route(
            "/api/v1/projects/:id/screens/:screenId/verify-live",
            post(handle_verify_live),
        )
}

/// Capability-token iframe/asset proxy routes (protected by `cors_and_loopback_middleware` + 128-bit `sessionId`).
pub fn live_preview_frame_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/live-preview/:sessionId",
            get(handle_get_live_preview_root),
        )
        .route(
            "/api/v1/live-preview/:sessionId/",
            get(handle_get_live_preview_root),
        )
        .route(
            "/api/v1/live-preview/:sessionId/*path",
            get(handle_get_live_preview_subpath),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_detect_3d_and_runtime_classifies_2d_webgl_inline_and_http_preview() {
        let plain = detect_3d_and_runtime("<main><h1>Dashboard</h1></main>", &[]);
        assert!(!plain.has_3d_fx);
        assert!(!plain.requires_local_http);
        assert_eq!(plain.mode_hint, "inline-2d");

        let webgl_inline = detect_3d_and_runtime(
            "<canvas id='c'></canvas><script>const gl = c.getContext('webgl2'); const fs = 'void main(){ gl_FragColor = vec4(1.0); }';</script>",
            &[],
        );
        assert!(webgl_inline.has_3d_fx);
        assert!(!webgl_inline.requires_local_http);
        assert_eq!(webgl_inline.mode_hint, "webgl-inline");

        let esm_three = detect_3d_and_runtime(
            "<script type=\"module\">import * as THREE from 'three'; fetch('./scene.glb');</script>",
            &["assets/hero.glb".to_string(), "engine/core.wasm".to_string()],
        );
        assert!(esm_three.has_3d_fx);
        assert!(esm_three.requires_local_http);
        assert_eq!(esm_three.mode_hint, "3d-http-preview");
        assert!(esm_three.signals.contains(&"esm-module".to_string()));
        assert!(esm_three.signals.contains(&"3d-asset-file".to_string()));
        assert!(esm_three.signals.contains(&"wasm-asset".to_string()));
        assert!(esm_three.signals.contains(&"local-fetch".to_string()));
    }

    #[test]
    fn unit_validate_loopback_preview_url_blocks_ssrf_and_all_prohibited_ports() {
        assert!(validate_loopback_preview_url("http://127.0.0.1:5173/app", 4170).is_ok());
        assert!(validate_loopback_preview_url("http://localhost:3000", 4170).is_ok());

        for bad in [
            "",
            "https://127.0.0.1:5173",
            "https://example.com:443",
            "http://example.com:8080",
            "http://169.254.169.254:80/latest/meta-data",
            "http://192.168.1.5:3000",
            "http://10.0.0.2:8080",
            "http://[::1]:3000",
            "http://user:pass@127.0.0.1:3000",
            "file:///etc/passwd",
            "http://localhost",
            "http://127.0.0.1:4170/api/v1/health", // self-proxy blocked
            "http://127.0.0.1:5173/../../etc/passwd",
        ] {
            assert!(
                validate_loopback_preview_url(bad, 4170).is_err(),
                "expected SSRF rejection for '{bad}'"
            );
        }

        for &port in PROHIBITED_LIVE_PREVIEW_PORTS {
            let u1 = format!("http://127.0.0.1:{port}/");
            let u2 = format!("http://localhost:{port}/");
            assert!(
                validate_loopback_preview_url(&u1, 4170).is_err(),
                "prohibited port {port} must be rejected on 127.0.0.1"
            );
            assert!(
                validate_loopback_preview_url(&u2, 4170).is_err(),
                "prohibited port {port} must be rejected on localhost"
            );
        }
    }

    #[test]
    fn unit_injected_fiber_script_escapes_secrets_and_closing_script_tags() {
        let injected = inject_inspector_into_html(
            "<html><head><title>Test</title></head><body><div id='root'></div></body></html>",
            "sess</script><script>alert(1)",
            "sec\"</script>",
        );
        // Exactly one closing </script> (our own wrapper), never an unescaped injected </script>
        assert_eq!(injected.matches("</script>").count(), 1);
        assert!(injected.contains("COWOK_REACT_FIBER_SELECT"));
        assert!(injected.contains("COWOK_SET_INSPECT_MODE"));
        assert!(injected.contains("__reactFiber$"));
        assert!(injected.contains("<base href=\"/api/v1/live-preview/"));
        assert!(!injected.contains("postMessage(msg,'*')"));
        assert!(!injected.contains("postMessage(msg, '*')"));

        // Prepend <base> when <head> is absent
        let no_head = inject_inspector_into_html(
            "<html><body><main>Hi</main></body></html>",
            "0123456789abcdef0123456789abcdef",
            "sec",
        );
        assert!(no_head
            .starts_with("<base href=\"/api/v1/live-preview/0123456789abcdef0123456789abcdef/\">"));

        // Do not duplicate <base> when already present
        let has_base = inject_inspector_into_html(
            "<html><head><base href=\"/custom/\"></head><body></body></html>",
            "0123456789abcdef0123456789abcdef",
            "sec",
        );
        assert_eq!(has_base.to_ascii_lowercase().matches("<base").count(), 1);
    }

    #[test]
    fn unit_parse_own_live_preview_session_id_blocks_ssrf_bypasses() {
        let valid_sid = "0123456789abcdef0123456789abcdef";
        assert_eq!(
            parse_own_live_preview_session_id(&format!("/api/v1/live-preview/{valid_sid}/"), 4170),
            Some(valid_sid.to_string())
        );
        assert_eq!(
            parse_own_live_preview_session_id(
                &format!("http://127.0.0.1:4170/api/v1/live-preview/{valid_sid}/app.js"),
                4170
            ),
            Some(valid_sid.to_string())
        );
        assert_eq!(
            parse_own_live_preview_session_id(
                &format!("http://localhost:4170/api/v1/live-preview/{valid_sid}"),
                4170
            ),
            Some(valid_sid.to_string())
        );

        for bypass in [
            "http://127.0.0.1:pass@169.254.169.254/api/v1/live-preview/x",
            &format!("http://127.0.0.1:pass@169.254.169.254/api/v1/live-preview/{valid_sid}/"),
            "http://127.0.0.1:6379/?q=/api/v1/live-preview/",
            &format!("http://127.0.0.1:6379/?q=/api/v1/live-preview/{valid_sid}/"),
            &format!("http://127.0.0.1:5173/api/v1/live-preview/{valid_sid}/"), // wrong port
            "http://127.0.0.1:4170/api/v1/live-preview/short",
            "http://127.0.0.1:4170/api/v1/health",
            &format!("//169.254.169.254/api/v1/live-preview/{valid_sid}/"),
        ] {
            assert_eq!(
                parse_own_live_preview_session_id(bypass, 4170),
                None,
                "expected None for bypass '{bypass}'"
            );
        }
    }

    #[test]
    fn unit_png_pixel_decoding_and_console_error_extraction() {
        use html_forge::pptx_ir::{encode_solid_png, PptxColor};

        let white_png = encode_solid_png(8, 8, &PptxColor::opaque("FFFFFF"));
        let black_png = encode_solid_png(8, 8, &PptxColor::opaque("000000"));
        let decoded_white = decode_png_pixels(&white_png).expect("decode white png");
        assert_eq!(decoded_white.len(), 8 * 8 * 4);
        assert!(decoded_white.iter().all(|&b| b == 255));
        // Decoded solid white RGBA pixels have 0.0 entropy (all bytes = 255), unlike compressed PNG zlib bytes
        assert_eq!(compute_png_shannon_entropy(&white_png), 0.0);
        assert_eq!(compute_png_pixel_delta(&white_png, &white_png), 0.0);
        // White (255,255,255,255) vs Black (0,0,0,255): 3 channels differ per 64 pixels = 192
        assert_eq!(compute_png_pixel_delta(&white_png, &black_png), 192.0);

        let stderr = "\
[123:456:INFO:gl_display.cc] Normal GPU log\n\
[123:456:ERROR:CONSOLE(12)] \"Boom\", source: http://127.0.0.1:4170/app.js (12)\n\
[123:456:INFO:CONSOLE(15)] \"Uncaught ReferenceError: foo is not defined\"\n\
[123:456:INFO:CONSOLE(20)] \"Uncaught TypeError: Cannot read properties of null\"\n";
        let errs = extract_chromium_console_errors(stderr);
        assert_eq!(errs.len(), 3);
        assert!(errs[0].contains("ERROR:CONSOLE"));
        assert!(errs[1].contains("ReferenceError"));
        assert!(errs[2].contains("TypeError"));
    }

    #[tokio::test]
    async fn unit_p1_a10_verify_live_worker_or_cdp_failure_maps_to_503() {
        let fake_chrome = tempfile::NamedTempFile::new().expect("temp file");
        let res = verify_live_with_chromium_bin_inner(
            Some(fake_chrome.path().to_string_lossy().to_string()),
            4170,
            String::new(),
            Some("<!DOCTYPE html><html><body><h1>Hi</h1></body></html>".to_string()),
            false,
            1280,
            720,
            false,
        )
        .await;
        let http = verify_live_result_to_response(res, String::new(), "req-p1-a10".to_string());
        assert_eq!(http.status(), StatusCode::SERVICE_UNAVAILABLE);

        let breaker_res = VerifyLiveResponse {
            status: "FAIL".to_string(),
            preview_url: String::new(),
            has_3d_fx: false,
            shannon_entropy: 0.0,
            idle_pixel_delta: 0.0,
            overflow_x: 0.0,
            console_error_count: 1,
            console_errors: vec!["Chromium CDP circuit breaker is open".to_string()],
            button_checks_total: 0,
            button_checks_passed: 0,
            poster_png_data_url: None,
            message: "Chromium CDP circuit breaker is open; skipping live verification until cooldown elapses.".to_string(),
        };
        let http_breaker =
            verify_live_result_to_response(breaker_res, String::new(), "req-p1-a10-cb".to_string());
        assert_eq!(http_breaker.status(), StatusCode::SERVICE_UNAVAILABLE);
    }
}
