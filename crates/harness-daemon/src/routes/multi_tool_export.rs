// @story 15.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06, AC-07
//! Multi-Tool Design Export Routes:
//! - `POST /api/v1/export/figma-scene` (Pinned 1440x900 preflight & `.cowok-figma.json` v2)
//! - `POST /api/v1/export/canva-ready` (Tier 1 Local-First `<= 300 MB` disk-staged bundle)
//! - `POST /api/v1/connectors/canva/import` (Tier 2 Optional `EXTENSION_PLUGIN` with Air-Gapped kill switch,
//!   OAuth 2.0 PKCE + RFC 8252 loopback, single-flight refresh, `0o600` Vault, `V36` restart recovery)

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::future::Future;
use std::io::Read as _;
use std::net::TcpListener;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{
    engine::general_purpose::{STANDARD as B64_STD, URL_SAFE_NO_PAD},
    Engine as _,
};
use chrono::{DateTime, NaiveDateTime, Utc};
use domain::HarnessError;
use html_forge::canva_export::{
    build_and_stage_canva_ready_bundle, CanvaReadyBundle, CanvaReadyInput,
    CANVA_DEFAULT_MAX_RASTER_DPI, CANVA_MAX_PPTX_BYTES,
};
use html_forge::export_bundler::{ExportBundlerError, MAX_BUNDLE_BYTES};
use html_forge::figma_scene::{
    build_figma_scene_v2, capture_chromium_figma_preflight, contains_unresolved_css_expr,
    sanitize_external_design_label, FigmaExportMode, FigmaExportState, FigmaPreflightReport,
    FigmaSceneGraphV2, FigmaSceneNodeInput, FigmaScenePreflightInput, MissingFontRemediation,
    FIGMA_PINNED_ROOT_FONT_SIZE_PX, FIGMA_PINNED_VIEWPORT_HEIGHT, FIGMA_PINNED_VIEWPORT_WIDTH,
};
use html_forge::visual_qc::discover_local_chromium_binary;
use rand::rngs::OsRng;
use rand::RngCore;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spec_registry::retry_on_busy;
use uuid::Uuid;
use zeroize::Zeroizing;

use super::legacy_specs::constant_time_eq;
use super::split_export::{
    enforce_pre_export_qc_gate, err_resp, extract_request_id, map_bundler_err, ok_resp,
    persist_export_audit_run, require_caller, require_export_role, resolve_tenant_for_project,
    run_blocking_export_tracked, ExportAuditRecord,
};
use super::telemetry_pii::resolve_telemetry_host_client;
use super::visual_qc::shared_cdp_evaluator;
use super::DaemonAppState;
use crate::daemon_auth::VerifiedLegacyIngress;
use crate::vault::VaultStore;

const MAX_MULTI_EXPORT_HTTP_BODY_BYTES: usize = MAX_BUNDLE_BYTES + (2 * 1024 * 1024);
pub const CANVA_CONNECT_PLUGIN_ID: &str = "canva-connect-push-plugin";
pub const CANVA_MAX_POLL_ATTEMPTS: i64 = 8;
pub const CANVA_DEFAULT_API_BASE_URL: &str = "https://api.canva.com";
pub const CANVA_OAUTH_AUTHORIZE_URL: &str = "https://www.canva.com/api/oauth/authorize";
const MAX_RETRY_AFTER_SECS: u64 = 60;

/// Workspace-isolated infrastructure ports strictly forbidden for OAuth loopback or test endpoints.
pub const PROHIBITED_INFRA_PORTS: &[u16] = &[
    3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 6390, 7000, 11434, 54321, 54322, 54323,
    54324,
];

pub const V36_FALLBACK_DDL: &str =
    include_str!("../../../spec-registry/migrations/V36__story_15_2_canva_import_jobs.sql");

pub fn ensure_v36_tables(conn: &mut rusqlite::Connection) -> Result<(), rusqlite::Error> {
    let has_canva_jobs = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'canva_import_jobs'",
            [],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    let export_runs_sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'export_bundle_runs'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let has_extended_export_runs = export_runs_sql
        .as_deref()
        .is_some_and(|sql| sql.contains("'FIGMA_SCENE'") && sql.contains("'CANVA_READY'"));
    if has_canva_jobs && has_extended_export_runs {
        return Ok(());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(V36_FALLBACK_DDL)?;
    tx.commit()
}

/// Reconciles any `canva_import_jobs` left in `'polling'` from a prior crashed/restarted daemon
/// session cleanly into `'failed_retryable'` (`DAEMON_RESTART_POLL_INTERRUPTED`, `AC-06`, `BS-06`).
pub fn reconcile_stalled_canva_import_jobs(
    conn: &mut rusqlite::Connection,
) -> Result<usize, HarnessError> {
    ensure_v36_tables(conn).map_err(|e| HarnessError::ValidationFailed {
        reason: format!("ensure V36 canva_import_jobs failed: {e}"),
    })?;
    let now = Utc::now().timestamp_millis();
    retry_on_busy("reconcile_stalled_canva_import_jobs", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let changed = tx.execute(
            "UPDATE canva_import_jobs
             SET status = 'failed_retryable',
                 error_code = 'DAEMON_RESTART_POLL_INTERRUPTED',
                 updated_at = ?1
             WHERE status = 'polling'",
            params![now],
        )?;
        tx.commit()?;
        Ok(changed)
    })
}

/// Returns true when `COWOK_AIRGAPPED` is active (`1 | true | yes | on`).
pub fn is_airgapped_mode() -> bool {
    std::env::var("COWOK_AIRGAPPED")
        .map(|v| {
            matches!(
                v.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

/// Checks if the optional Tier 2 Canva Connect `EXTENSION_PLUGIN` is enabled for `(tenant_id, project_id)`.
pub fn is_canva_connect_plugin_enabled(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
) -> bool {
    if let Ok(env_flag) = std::env::var("COWOK_CANVA_CONNECT_ENABLED") {
        let norm = env_flag.trim().to_ascii_lowercase();
        if matches!(norm.as_str(), "0" | "false" | "off" | "no") {
            return false;
        }
        if matches!(norm.as_str(), "1" | "true" | "on" | "yes") {
            return true;
        }
    }

    let active_in_skill_plugins = conn
        .query_row(
            "SELECT 1
             FROM skill_plugins
             WHERE tenant_id = ?1
               AND project_id = ?2
               AND plugin_slug = ?3
               AND lifecycle_state = 'ACTIVE'
               AND quarantined = 0
             LIMIT 1",
            params![tenant_id.trim(), project_id.trim(), CANVA_CONNECT_PLUGIN_ID],
            |_| Ok(true),
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or(false);
    if active_in_skill_plugins {
        return true;
    }

    let verdicts_result: Result<Vec<String>, rusqlite::Error> = conn
        .prepare(
            "SELECT security_scan_verdict
             FROM user_skill_registry
             WHERE tenant_id = ?1
               AND (project_id = ?2 OR project_id IS NULL)
               AND skill_slug = ?3
             ORDER BY CASE WHEN project_id IS NOT NULL THEN 0 ELSE 1 END, created_at DESC",
        )
        .and_then(|mut stmt| {
            let rows = stmt.query_map(
                params![tenant_id.trim(), project_id.trim(), CANVA_CONNECT_PLUGIN_ID],
                |r| r.get::<_, String>(0),
            )?;
            rows.collect()
        });

    match verdicts_result {
        Ok(verdicts) if !verdicts.is_empty() => verdicts.iter().all(|v| v == "PASS"),
        _ => false,
    }
}

pub fn is_prohibited_loopback_port(port: u16) -> bool {
    PROHIBITED_INFRA_PORTS.contains(&port)
}

/// Binds an ephemeral `127.0.0.1:<port>` RFC 8252 loopback callback listener while strictly
/// excluding all prohibited workspace infrastructure ports (`6379..=6390`, `5000`, `7000`, etc.).
pub fn bind_rfc8252_ephemeral_loopback() -> Result<(TcpListener, u16), HarnessError> {
    for _ in 0..16 {
        let listener =
            TcpListener::bind("127.0.0.1:0").map_err(|e| HarnessError::ValidationFailed {
                reason: format!("Failed to bind RFC 8252 loopback listener: {e}"),
            })?;
        let port = listener
            .local_addr()
            .map_err(|e| HarnessError::ValidationFailed {
                reason: format!("Failed to inspect RFC 8252 loopback port: {e}"),
            })?
            .port();
        if !is_prohibited_loopback_port(port) {
            return Ok((listener, port));
        }
    }
    Err(HarnessError::ValidationFailed {
        reason: "Unable to allocate non-prohibited RFC 8252 loopback port".to_string(),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PkceAuthChallenge {
    pub code_verifier: Zeroizing<String>,
    pub code_challenge: String,
    pub state: String,
}

pub fn generate_pkce_challenge() -> PkceAuthChallenge {
    let mut verifier_bytes = [0u8; 32];
    let mut state_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut verifier_bytes);
    OsRng.fill_bytes(&mut state_bytes);
    let code_verifier = Zeroizing::new(URL_SAFE_NO_PAD.encode(verifier_bytes));
    let mut hasher = Sha256::new();
    hasher.update(code_verifier.as_bytes());
    let challenge_digest = hasher.finalize();
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_digest);
    let state = URL_SAFE_NO_PAD.encode(state_bytes);
    PkceAuthChallenge {
        code_verifier,
        code_challenge,
        state,
    }
}

/// Verifies OAuth 2.0 `state` CSRF parameter in constant time (`AC-06`).
pub fn verify_oauth_state_csrf(
    expected_state: &str,
    received_state: &str,
) -> Result<(), HarnessError> {
    let exp = expected_state.trim();
    let got = received_state.trim();
    if exp.is_empty() || got.is_empty() || !constant_time_eq(exp.as_bytes(), got.as_bytes()) {
        return Err(HarnessError::ValidationFailed {
            reason: "OAUTH_STATE_CSRF_MISMATCH: Invalid or missing OAuth state parameter"
                .to_string(),
        });
    }
    Ok(())
}

const OAUTH_PENDING_TTL_MS: i64 = 10 * 60 * 1000;
const OAUTH_PENDING_MAX_ENTRIES: usize = 1024;
const CANVA_OAUTH_SCOPE: &str = "design:content:write design:meta:read";

#[derive(Clone)]
struct PendingOAuthEntry {
    code_verifier: Zeroizing<String>,
    tenant_id: String,
    project_id: String,
    redirect_uri: String,
    expires_at_ms: i64,
}

fn pending_canva_oauth_store() -> &'static std::sync::Mutex<HashMap<String, PendingOAuthEntry>> {
    static STORE: OnceLock<std::sync::Mutex<HashMap<String, PendingOAuthEntry>>> = OnceLock::new();
    STORE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn store_pending_canva_oauth(state: String, entry: PendingOAuthEntry) {
    let now = Utc::now().timestamp_millis();
    let mut guard = pending_canva_oauth_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, v| v.expires_at_ms > now);
    if guard.len() >= OAUTH_PENDING_MAX_ENTRIES {
        if let Some(oldest_key) = guard
            .iter()
            .min_by_key(|(_, v)| v.expires_at_ms)
            .map(|(k, _)| k.clone())
        {
            guard.remove(&oldest_key);
        }
    }
    guard.insert(state, entry);
}

fn peek_pending_canva_oauth_by_state(
    received_state: &str,
) -> Result<PendingOAuthEntry, &'static str> {
    let now = Utc::now().timestamp_millis();
    let mut guard = pending_canva_oauth_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, v| v.expires_at_ms > now);
    let matched_key = guard
        .keys()
        .find(|expected| verify_oauth_state_csrf(expected, received_state).is_ok())
        .cloned();
    let Some(key) = matched_key else {
        return Err("OAUTH_STATE_CSRF_MISMATCH");
    };
    Ok(guard.get(&key).expect("entry just verified").clone())
}

fn take_pending_canva_oauth_by_state(
    received_state: &str,
) -> Result<PendingOAuthEntry, &'static str> {
    let now = Utc::now().timestamp_millis();
    let mut guard = pending_canva_oauth_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, v| v.expires_at_ms > now);
    let matched_key = guard
        .keys()
        .find(|expected| verify_oauth_state_csrf(expected, received_state).is_ok())
        .cloned();
    let Some(key) = matched_key else {
        return Err("OAUTH_STATE_CSRF_MISMATCH");
    };
    Ok(guard.remove(&key).expect("entry just verified"))
}

fn percent_decode_query_value(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(val) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(val);
                i += 3;
                continue;
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn take_pending_canva_oauth(
    tenant_id: &str,
    project_id: &str,
    received_state: &str,
) -> Result<PendingOAuthEntry, &'static str> {
    let now = Utc::now().timestamp_millis();
    let mut guard = pending_canva_oauth_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, v| v.expires_at_ms > now);
    let matched_key = guard
        .keys()
        .find(|expected| verify_oauth_state_csrf(expected, received_state).is_ok())
        .cloned();
    let Some(key) = matched_key else {
        return Err("OAUTH_STATE_CSRF_MISMATCH");
    };
    let Some(entry) = guard.get(&key) else {
        return Err("OAUTH_STATE_CSRF_MISMATCH");
    };
    if entry.tenant_id.trim() != tenant_id.trim() || entry.project_id.trim() != project_id.trim() {
        return Err("OAUTH_STATE_TENANT_MISMATCH");
    }
    Ok(guard.remove(&key).expect("entry just verified"))
}

fn percent_encode_query_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

fn sanitize_https_design_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    if parsed.scheme().eq_ignore_ascii_case("https") && parsed.host_str().is_some() {
        Some(parsed.to_string())
    } else {
        None
    }
}

fn is_localhost_base_url_allowed() -> bool {
    if cfg!(test) {
        return true;
    }
    std::env::var("COWOK_CANVA_ALLOW_LOCALHOST_BASE_URL")
        .map(|v| {
            matches!(
                v.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

/// Redacts `access_token`, `refresh_token`, `code_verifier`, `Bearer <secret>`, and any explicitly
/// provided secret literals so zero credentials leak into logs, API errors, or `.cowok-figma.json`.
pub fn redact_canva_secrets(input: &str, known_secrets: &[&str]) -> String {
    let mut out = input.to_string();
    for secret in known_secrets {
        let trimmed = secret.trim();
        if !trimmed.is_empty() {
            out = out.replace(trimmed, "[REDACTED]");
        }
    }
    for key in [
        "access_token",
        "refresh_token",
        "code_verifier",
        "client_secret",
        "accesstoken",
        "refreshtoken",
        "codeverifier",
        "clientsecret",
    ] {
        out = redact_kv_key(&out, key);
    }
    out = redact_bearer_tokens(&out);
    out
}

fn redact_kv_key(input: &str, key: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut idx = 0usize;
    while let Some(rel) = lower[idx..].find(key) {
        let pos = idx + rel;
        out.push_str(&input[idx..pos + key.len()]);
        let mut cursor = pos + key.len();
        let bytes = input.as_bytes();
        // Match `key=val`, `"key":"val"`, `key: val`
        while cursor < bytes.len() && matches!(bytes[cursor], b'"' | b'\'' | b':' | b'=' | b' ') {
            out.push(bytes[cursor] as char);
            cursor += 1;
        }
        if cursor < bytes.len() {
            let mut end = cursor;
            while end < bytes.len()
                && !matches!(
                    bytes[end],
                    b'"' | b'\'' | b'&' | b',' | b'}' | b' ' | b'\n' | b'\r' | b';'
                )
            {
                end += 1;
            }
            if end > cursor {
                out.push_str("[REDACTED]");
                idx = end;
                continue;
            }
        }
        idx = cursor;
    }
    out.push_str(&input[idx..]);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut idx = 0usize;
    while let Some(rel) = lower[idx..].find("bearer ") {
        let pos = idx + rel;
        out.push_str(&input[idx..pos + 7]);
        let mut end = pos + 7;
        let bytes = input.as_bytes();
        while end < bytes.len()
            && !matches!(
                bytes[end],
                b' ' | b'"' | b'\'' | b'\n' | b'\r' | b',' | b'}'
            )
        {
            end += 1;
        }
        if end > pos + 7 {
            out.push_str("[REDACTED]");
            idx = end;
        } else {
            idx = pos + 7;
        }
    }
    out.push_str(&input[idx..]);
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaOAuthTokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_ms: i64,
    #[serde(default)]
    pub token_epoch: u64,
}

pub fn store_canva_oauth_tokens(
    vault: &VaultStore,
    tenant_id: &str,
    tokens: &CanvaOAuthTokens,
) -> Result<String, String> {
    let payload = Zeroizing::new(serde_json::to_string(tokens).map_err(|e| e.to_string())?);
    vault.upsert_secret_scoped(tenant_id, "canva_connect", &payload, None)
}

pub fn load_canva_oauth_tokens(
    vault: &VaultStore,
    tenant_id: &str,
) -> Result<Option<CanvaOAuthTokens>, String> {
    if !vault.vault_path().exists() {
        return Ok(None);
    }
    let secrets = vault.unseal_secrets(None)?;
    let scoped = VaultStore::scoped_key(tenant_id, "canva_connect");
    let Some(raw) = secrets.get(&scoped) else {
        return Ok(None);
    };
    let parsed: CanvaOAuthTokens = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid stored Canva OAuth payload: {e}"))?;
    Ok(Some(parsed))
}

fn canva_refresh_mutex_for_tenant(tenant_id: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCK_MAP: OnceLock<std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
        OnceLock::new();
    let map = LOCK_MAP.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(tenant_id.trim().to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
    )
}

/// Executes single-flight OAuth token refresh per tenant (`AC-06`). Concurrent callers that arrive
/// while a refresh is already in progress observe the bumped `token_epoch` in Vault after
/// acquiring the lock and reuse the fresh token without issuing duplicate refresh requests.
pub async fn refresh_canva_token_single_flight<F, Fut>(
    vault: &VaultStore,
    tenant_id: &str,
    observed_epoch: u64,
    refresh_op: F,
) -> Result<CanvaOAuthTokens, HarnessError>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<CanvaOAuthTokens, HarnessError>>,
{
    if is_airgapped_mode() {
        return Err(HarnessError::ValidationFailed {
            reason: "AIRGAPPED_MODE_BLOCKED: Canva OAuth token refresh is locked while COWOK_AIRGAPPED=1".to_string(),
        });
    }
    let lock = canva_refresh_mutex_for_tenant(tenant_id);
    let _guard = lock.lock().await;

    let vault_read = vault.clone();
    let tid_read = tenant_id.to_string();
    let existing =
        tokio::task::spawn_blocking(move || load_canva_oauth_tokens(&vault_read, &tid_read))
            .await
            .map_err(|_| HarnessError::ValidationFailed {
                reason: "Vault read worker task failed".to_string(),
            })?
            .map_err(|e| HarnessError::ValidationFailed {
                reason: redact_canva_secrets(
                    &format!("Failed loading Canva OAuth tokens: {e}"),
                    &[],
                ),
            })?;

    if let Some(ref current) = existing {
        if current.token_epoch > observed_epoch {
            return Ok(current.clone());
        }
    }

    let mut refreshed = refresh_op().await?;
    let base_epoch = existing
        .as_ref()
        .map(|t| t.token_epoch)
        .unwrap_or(0)
        .max(observed_epoch);
    refreshed.token_epoch = base_epoch.saturating_add(1);

    let vault_write = vault.clone();
    let tid_write = tenant_id.to_string();
    let tokens_write = refreshed.clone();
    tokio::task::spawn_blocking(move || {
        store_canva_oauth_tokens(&vault_write, &tid_write, &tokens_write)
    })
    .await
    .map_err(|_| HarnessError::ValidationFailed {
        reason: "Vault write worker task failed".to_string(),
    })?
    .map_err(|e| HarnessError::ValidationFailed {
        reason: redact_canva_secrets(
            &format!("Failed sealing refreshed Canva OAuth tokens: {e}"),
            &[&refreshed.access_token],
        ),
    })?;
    Ok(refreshed)
}

fn parse_http_retry_after_date_secs(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    let target_ts = DateTime::parse_from_rfc2822(trimmed)
        .map(|dt| dt.timestamp())
        .or_else(|_| {
            NaiveDateTime::parse_from_str(trimmed, "%a, %d %b %Y %H:%M:%S GMT")
                .map(|ndt| ndt.and_utc().timestamp())
        })
        .or_else(|_| {
            NaiveDateTime::parse_from_str(trimmed, "%A, %d-%b-%y %H:%M:%S GMT")
                .map(|ndt| ndt.and_utc().timestamp())
        })
        .ok()?;
    let delta = target_ts.saturating_sub(Utc::now().timestamp());
    Some(delta.clamp(1, MAX_RETRY_AFTER_SECS as i64) as u64)
}

pub fn parse_retry_after_seconds(header_val: Option<&str>, attempt: u32) -> u64 {
    if let Some(raw) = header_val {
        if let Ok(secs) = raw.trim().parse::<u64>() {
            return secs.clamp(1, MAX_RETRY_AFTER_SECS);
        }
        if let Some(secs) = parse_http_retry_after_date_secs(raw) {
            return secs;
        }
    }
    let exp = 1u64 << attempt.min(5);
    exp.clamp(1, MAX_RETRY_AFTER_SECS)
}

#[derive(Debug, Clone)]
pub struct AirgapGuardedCanvaClient {
    base_url: String,
    client: reqwest::Client,
}

impl AirgapGuardedCanvaClient {
    /// Constructs a Canva Connect HTTP client, failing closed immediately (`0` outbound
    /// connections) if `COWOK_AIRGAPPED=1` or the `Canva Connect` plugin is disabled (`AC-05`).
    pub fn new(
        plugin_enabled: bool,
        base_url_override: Option<&str>,
    ) -> Result<Self, CanvaHttpError> {
        if is_airgapped_mode() {
            return Err(CanvaHttpError::AirgappedBlocked);
        }
        if !plugin_enabled {
            return Err(CanvaHttpError::PluginDisabled);
        }
        let base_url = base_url_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                std::env::var("COWOK_CANVA_API_BASE_URL")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| CANVA_DEFAULT_API_BASE_URL.to_string());

        let parsed = reqwest::Url::parse(&base_url).map_err(|_| CanvaHttpError::InvalidEndpoint)?;
        if let Some(port) = parsed.port_or_known_default() {
            if is_prohibited_loopback_port(port) {
                return Err(CanvaHttpError::ProhibitedPort(port));
            }
        }
        let is_loopback = matches!(parsed.host_str(), Some("127.0.0.1" | "localhost"));
        if parsed.scheme() != "https"
            && !(parsed.scheme() == "http" && is_loopback && is_localhost_base_url_allowed())
        {
            return Err(CanvaHttpError::InvalidEndpoint);
        }

        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| CanvaHttpError::InvalidEndpoint)?;

        Ok(Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            client,
        })
    }

    /// Exchanges an OAuth 2.0 PKCE authorization code at `POST /v1/oauth/token`.
    pub async fn exchange_oauth_code(
        &self,
        code: &str,
        code_verifier: &str,
        redirect_uri: &str,
    ) -> Result<CanvaOAuthTokens, CanvaHttpError> {
        if is_airgapped_mode() {
            return Err(CanvaHttpError::AirgappedBlocked);
        }
        let client_id = std::env::var("COWOK_CANVA_CLIENT_ID")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "cowok-design-canva-connect".to_string());
        let url = format!("{}/v1/oauth/token", self.base_url);
        let resp = self
            .client
            .post(&url)
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code.trim()),
                ("code_verifier", code_verifier.trim()),
                ("redirect_uri", redirect_uri.trim()),
                ("client_id", client_id.as_str()),
            ])
            .send()
            .await
            .map_err(|e| {
                CanvaHttpError::Transport(redact_canva_secrets(
                    &e.to_string(),
                    &[code, code_verifier],
                ))
            })?;

        let status = resp.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let retry_after = resp
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok());
            return Err(CanvaHttpError::RateLimited {
                retry_after_secs: parse_retry_after_seconds(retry_after, 1),
            });
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(CanvaHttpError::UpstreamStatus {
                status: status.as_u16(),
                message: redact_canva_secrets(&body, &[code, code_verifier]),
            });
        }

        #[derive(Deserialize)]
        struct OAuthTokenResp {
            access_token: String,
            #[serde(default)]
            refresh_token: Option<String>,
            #[serde(default = "default_oauth_expires_in")]
            expires_in: i64,
        }
        fn default_oauth_expires_in() -> i64 {
            3600
        }

        let token_resp: OAuthTokenResp = resp.json().await.map_err(|e| {
            CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[code, code_verifier]))
        })?;
        if token_resp.access_token.trim().is_empty() {
            return Err(CanvaHttpError::Transport(
                "Empty access_token in Canva OAuth token response".to_string(),
            ));
        }
        let expires_in_ms = token_resp.expires_in.max(60).saturating_mul(1000);
        Ok(CanvaOAuthTokens {
            access_token: token_resp.access_token,
            refresh_token: token_resp.refresh_token,
            expires_at_ms: Utc::now().timestamp_millis().saturating_add(expires_in_ms),
            token_epoch: 1,
        })
    }

    /// Refreshes an expired or near-expiry OAuth 2.0 token via `POST /v1/oauth/token`
    /// (`grant_type=refresh_token`).
    pub async fn refresh_oauth_token(
        &self,
        refresh_token: &str,
    ) -> Result<CanvaOAuthTokens, CanvaHttpError> {
        if is_airgapped_mode() {
            return Err(CanvaHttpError::AirgappedBlocked);
        }
        let trimmed_refresh = refresh_token.trim();
        if trimmed_refresh.is_empty() {
            return Err(CanvaHttpError::Transport(
                "Missing Canva OAuth refresh_token".to_string(),
            ));
        }
        let client_id = std::env::var("COWOK_CANVA_CLIENT_ID")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "cowok-design-canva-connect".to_string());
        let url = format!("{}/v1/oauth/token", self.base_url);
        let resp = self
            .client
            .post(&url)
            .form(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", trimmed_refresh),
                ("client_id", client_id.as_str()),
            ])
            .send()
            .await
            .map_err(|e| {
                CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[trimmed_refresh]))
            })?;

        let status = resp.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let retry_after = resp
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok());
            return Err(CanvaHttpError::RateLimited {
                retry_after_secs: parse_retry_after_seconds(retry_after, 1),
            });
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(CanvaHttpError::UpstreamStatus {
                status: status.as_u16(),
                message: redact_canva_secrets(&body, &[trimmed_refresh]),
            });
        }

        #[derive(Deserialize)]
        struct OAuthRefreshResp {
            access_token: String,
            #[serde(default)]
            refresh_token: Option<String>,
            #[serde(default = "default_oauth_refresh_expires_in")]
            expires_in: i64,
        }
        fn default_oauth_refresh_expires_in() -> i64 {
            3600
        }

        let token_resp: OAuthRefreshResp = resp.json().await.map_err(|e| {
            CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[trimmed_refresh]))
        })?;
        if token_resp.access_token.trim().is_empty() {
            return Err(CanvaHttpError::Transport(
                "Empty access_token in Canva OAuth refresh response".to_string(),
            ));
        }
        let expires_in_ms = token_resp.expires_in.max(60).saturating_mul(1000);
        let next_refresh = token_resp
            .refresh_token
            .filter(|s| !s.trim().is_empty())
            .or_else(|| Some(trimmed_refresh.to_string()));
        Ok(CanvaOAuthTokens {
            access_token: token_resp.access_token,
            refresh_token: next_refresh,
            expires_at_ms: Utc::now().timestamp_millis().saturating_add(expires_in_ms),
            token_epoch: 1,
        })
    }

    /// Calls Canva Connect `POST /v1/imports` with bounded `429 Retry-After` polling backoff.
    pub async fn submit_import(
        &self,
        access_token: &str,
        title: &str,
        idempotency_key: &str,
        artifact_sha256: &str,
        staged_pptx_bytes: Option<&[u8]>,
    ) -> Result<CanvaConnectExternalResponse, CanvaHttpError> {
        if is_airgapped_mode() {
            return Err(CanvaHttpError::AirgappedBlocked);
        }
        let url = format!("{}/v1/imports", self.base_url);
        let mut payload = serde_json::json!({
            "title": sanitize_external_design_label(title),
            "artifactSha256": artifact_sha256,
        });
        if let Some(bytes) = staged_pptx_bytes {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert(
                    "artifactBase64".to_string(),
                    serde_json::Value::String(B64_STD.encode(bytes)),
                );
            }
        }
        let resp = self
            .client
            .post(&url)
            .bearer_auth(access_token)
            .header("Idempotency-Key", idempotency_key)
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[access_token]))
            })?;

        self.parse_import_response(resp, access_token).await
    }

    /// Polls Canva Connect `GET /v1/imports/{external_job_id}` (`AC-06`).
    pub async fn poll_import_job(
        &self,
        access_token: &str,
        external_job_id: &str,
    ) -> Result<CanvaConnectExternalResponse, CanvaHttpError> {
        if is_airgapped_mode() {
            return Err(CanvaHttpError::AirgappedBlocked);
        }
        let encoded_id = percent_encode_query_value(external_job_id.trim());
        let url = format!("{}/v1/imports/{encoded_id}", self.base_url);
        let resp = self
            .client
            .get(&url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| {
                CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[access_token]))
            })?;

        self.parse_import_response(resp, access_token).await
    }

    async fn parse_import_response(
        &self,
        resp: reqwest::Response,
        access_token: &str,
    ) -> Result<CanvaConnectExternalResponse, CanvaHttpError> {
        let status = resp.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let retry_after = resp
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok());
            return Err(CanvaHttpError::RateLimited {
                retry_after_secs: parse_retry_after_seconds(retry_after, 1),
            });
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(CanvaHttpError::UpstreamStatus {
                status: status.as_u16(),
                message: redact_canva_secrets(&body, &[access_token]),
            });
        }
        let mut parsed: CanvaConnectExternalResponse = resp.json().await.map_err(|e| {
            CanvaHttpError::Transport(redact_canva_secrets(&e.to_string(), &[access_token]))
        })?;
        parsed.design_url = sanitize_https_design_url(parsed.design_url.as_deref());
        Ok(parsed)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaConnectExternalResponse {
    pub job_id: String,
    pub status: String,
    #[serde(default)]
    pub design_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CanvaHttpError {
    AirgappedBlocked,
    PluginDisabled,
    ProhibitedPort(u16),
    InvalidEndpoint,
    RateLimited { retry_after_secs: u64 },
    UpstreamStatus { status: u16, message: String },
    Transport(String),
}

// ============================================================================
// HTTP Request / Response DTOs
// ============================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaSceneExportRequest {
    pub project_id: String,
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub mode: FigmaExportMode,
    #[serde(default = "default_1440")]
    pub viewport_width: u32,
    #[serde(default = "default_900")]
    pub viewport_height: u32,
    #[serde(default = "default_16")]
    pub root_font_size_px: f64,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub nodes: Vec<FigmaSceneNodeInput>,
    #[serde(default)]
    pub available_figma_fonts: Option<BTreeSet<String>>,
    #[serde(default)]
    pub design_tokens: BTreeMap<String, String>,
    #[serde(default)]
    pub override_qc_warning: bool,
}

fn default_1440() -> u32 {
    FIGMA_PINNED_VIEWPORT_WIDTH
}

fn default_900() -> u32 {
    FIGMA_PINNED_VIEWPORT_HEIGHT
}

fn default_16() -> f64 {
    FIGMA_PINNED_ROOT_FONT_SIZE_PX
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FigmaSceneExportData {
    pub export_id: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot_id: Option<String>,
    pub scene: FigmaSceneGraphV2,
    pub qc_gate_status: String,
    pub qc_override_acknowledged: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FigmaPreflightErrorEnvelope {
    error: String,
    message: String,
    state: FigmaExportState,
    missing_fonts: Vec<MissingFontRemediation>,
    unresolved_css_errors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    viewport_error: Option<String>,
    request_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaReadyExportRequest {
    pub project_id: String,
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub inline_css: Option<String>,
    #[serde(default)]
    pub cas_assets: BTreeMap<String, String>,
    #[serde(default = "default_canva_dpi")]
    pub max_raster_dpi: u16,
    #[serde(default = "default_true")]
    pub include_vector_pdf_kit: bool,
    #[serde(default)]
    pub override_qc_warning: bool,
}

fn default_canva_dpi() -> u16 {
    CANVA_DEFAULT_MAX_RASTER_DPI
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaReadyExportData {
    pub export_id: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot_id: Option<String>,
    pub bundle: CanvaReadyBundle,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    pub qc_gate_status: String,
    pub qc_override_acknowledged: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaConnectImportRequest {
    pub project_id: String,
    pub title: String,
    pub idempotency_key: String,
    pub artifact_sha256: String,
    #[serde(default = "default_canva_profile")]
    pub export_profile: String,
}

fn default_canva_profile() -> String {
    "canva-ready".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaImportJobDto {
    pub id: String,
    pub project_id: String,
    pub idempotency_key: String,
    pub external_job_id: Option<String>,
    pub design_url: Option<String>,
    pub title: String,
    pub export_profile: String,
    pub artifact_sha256: String,
    pub attempt_count: i64,
    pub next_poll_at: i64,
    pub error_code: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaOAuthStartRequest {
    pub project_id: String,
    #[serde(default)]
    pub headless_manual_fallback: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaOAuthStartData {
    pub authorize_url: String,
    pub redirect_uri: String,
    pub state: String,
    pub code_challenge_method: String,
    pub manual_code_paste_supported: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaOAuthExchangeRequest {
    pub project_id: String,
    pub state: String,
    pub code: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaOAuthExchangeData {
    pub connected: bool,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvaJobStatusQuery {
    pub project_id: String,
}

fn preflight_err_resp(report: FigmaPreflightReport, request_id: String) -> Response {
    let message = if let Some(ref vp) = report.viewport_error {
        vp.clone()
    } else if !report.missing_fonts.is_empty() {
        format!(
            "Figma preflight failed: {} font(s) must be mapped to explicit Figma-loadable families before export.",
            report.missing_fonts.len()
        )
    } else {
        "Figma preflight failed due to unresolved CSS expressions at 1440x900.".to_string()
    };
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        Json(FigmaPreflightErrorEnvelope {
            error: "FIGMA_PREFLIGHT_FAILED".to_string(),
            message,
            state: report.state,
            missing_fonts: report.missing_fonts,
            unresolved_css_errors: report.unresolved_css_errors,
            viewport_error: report.viewport_error,
            request_id,
        }),
    )
        .into_response()
}

async fn handle_post_figma_scene(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_export_role(&verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_MULTI_EXPORT_HTTP_BODY_BYTES {
        return map_bundler_err(
            ExportBundlerError::AssetSizeExceeded {
                actual_bytes: body.len(),
                limit_bytes: MAX_BUNDLE_BYTES,
            },
            request_id,
        );
    }
    let req: FigmaSceneExportRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid Figma scene export payload",
                request_id,
            );
        }
    };

    let telemetry_pool = state.registry.pool().clone();
    let telemetry_host = resolve_telemetry_host_client(&headers, "workbench");
    let worker_req_id = request_id.clone();
    run_blocking_export_tracked(telemetry_pool, telemetry_host, request_id, move || {
        let tenant_id = match resolve_tenant_for_project(
            &state,
            &req.project_id,
            &headers,
            &verified,
            &worker_req_id,
        ) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    worker_req_id,
                );
            }
        };
        let (qc_gate_status, qc_override_acknowledged) = match enforce_pre_export_qc_gate(
            &conn,
            &req.project_id,
            req.override_qc_warning,
            &worker_req_id,
        ) {
            Ok(v) => v,
            Err(resp) => return resp,
        };

        let title = req
            .title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Cowok Design Scene".to_string());

        let (resolved_nodes, collapsed_wrappers) = if req.nodes.is_empty() {
            if let Some(html_str) = req.html.as_deref().filter(|h| !h.trim().is_empty()) {
                let requires_computed_probe = html_str.to_ascii_lowercase().contains("<style")
                    || contains_unresolved_css_expr(html_str)
                    || req
                        .inline_css
                        .as_deref()
                        .is_some_and(|c| !c.trim().is_empty());
                if let Some(chrome_bin) = discover_local_chromium_binary() {
                    match capture_chromium_figma_preflight(
                        html_str,
                        req.inline_css.as_deref(),
                        &chrome_bin,
                    ) {
                        Ok(captured) => captured,
                        Err(probe_err) => {
                            if requires_computed_probe {
                                return preflight_err_resp(
                                    FigmaPreflightReport {
                                        state: FigmaExportState::PreflightFailed,
                                        missing_fonts: Vec::new(),
                                        unresolved_css_errors: vec![format!(
                                            "Pooled Chromium 1440x900 preflight failed fail-closed: {probe_err}"
                                        )],
                                        viewport_error: None,
                                    },
                                    worker_req_id,
                                );
                            }
                            (Vec::new(), 0)
                        }
                    }
                } else if requires_computed_probe {
                    return preflight_err_resp(
                        FigmaPreflightReport {
                            state: FigmaExportState::PreflightFailed,
                            missing_fonts: Vec::new(),
                            unresolved_css_errors: vec![
                                "Pooled Chromium binary unavailable for computed 1440x900 CSS/stylesheet preflight; supply pre-resolved nodes or run with local Chromium.".to_string(),
                            ],
                            viewport_error: None,
                        },
                        worker_req_id,
                    );
                } else {
                    (Vec::new(), 0)
                }
            } else {
                (Vec::new(), 0)
            }
        } else {
            (req.nodes, 0)
        };

        let scene = match build_figma_scene_v2(&FigmaScenePreflightInput {
            project_id: req.project_id.clone(),
            title,
            mode: req.mode,
            viewport_width: req.viewport_width,
            viewport_height: req.viewport_height,
            root_font_size_px: req.root_font_size_px,
            html: req.html,
            inline_css: req.inline_css,
            nodes: resolved_nodes,
            collapsed_wrapper_count: collapsed_wrappers,
            available_figma_fonts: req.available_figma_fonts,
            design_tokens: req.design_tokens,
        }) {
            Ok(s) => s,
            Err(report) => return preflight_err_resp(report, worker_req_id),
        };

        let export_id = Uuid::new_v4().to_string();
        let created_at = Utc::now().timestamp_millis();
        let approx_bytes = serde_json::to_vec(&scene).map(|v| v.len()).unwrap_or(0);

        if persist_export_audit_run(
            &mut conn,
            &ExportAuditRecord {
                id: &export_id,
                tenant_id: &tenant_id,
                project_id: &req.project_id,
                audience_mode: "SHARE_PRESENT",
                format: "FIGMA_SCENE",
                file_name: &scene.file_name,
                artifact_sha256: &scene.sha256,
                byte_size: approx_bytes,
                external_cdn_refs_count: 0,
                qc_gate_status: &qc_gate_status,
                qc_override_acknowledged,
                plugin_status: "NOT_APPLICABLE",
                created_at,
            },
        )
        .is_err()
        {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Failed persisting Figma Scene export audit receipt",
                worker_req_id,
            );
        }

        ok_resp(
            FigmaSceneExportData {
                export_id,
                project_id: req.project_id,
                snapshot_id: req.snapshot_id,
                scene,
                qc_gate_status,
                qc_override_acknowledged,
                created_at,
            },
            worker_req_id,
        )
    })
    .await
}

async fn handle_post_canva_ready(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_export_role(&verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_MULTI_EXPORT_HTTP_BODY_BYTES {
        return map_bundler_err(
            ExportBundlerError::AssetSizeExceeded {
                actual_bytes: body.len(),
                limit_bytes: MAX_BUNDLE_BYTES,
            },
            request_id,
        );
    }
    let req: CanvaReadyExportRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid Canva-Ready export payload",
                request_id,
            );
        }
    };

    let telemetry_pool = state.registry.pool().clone();
    let telemetry_host = resolve_telemetry_host_client(&headers, "workbench");
    let worker_req_id = request_id.clone();
    run_blocking_export_tracked(telemetry_pool, telemetry_host, request_id, move || {
        let tenant_id = match resolve_tenant_for_project(
            &state,
            &req.project_id,
            &headers,
            &verified,
            &worker_req_id,
        ) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    worker_req_id,
                );
            }
        };
        let (qc_gate_status, qc_override_acknowledged) = match enforce_pre_export_qc_gate(
            &conn,
            &req.project_id,
            req.override_qc_warning,
            &worker_req_id,
        ) {
            Ok(v) => v,
            Err(resp) => return resp,
        };

        let export_id = Uuid::new_v4().to_string();
        let staging_dir = state
            .registry
            .pool()
            .workspace_root()
            .join(".cowok-design")
            .join("exports")
            .join("canva-ready")
            .join(&export_id);

        let cdp_pool = shared_cdp_evaluator();
        let title = req
            .title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Canva Ready Design".to_string());
        let html = req
            .html
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                format!(
                    "<section data-slide=\"1\"><h1>{}</h1></section>",
                    sanitize_external_design_label(&title)
                )
            });

        let bundle = match build_and_stage_canva_ready_bundle(
            &CanvaReadyInput {
                title,
                html,
                inline_css: req.inline_css,
                cas_assets: req.cas_assets,
                locale: None,
                max_raster_dpi: req.max_raster_dpi,
                include_vector_pdf_kit: req.include_vector_pdf_kit,
                cdp_snapshot: None,
                max_pptx_bytes: Some(CANVA_MAX_PPTX_BYTES),
            },
            &staging_dir,
            Some(cdp_pool.as_ref()),
        ) {
            Ok(b) => b,
            Err(err) => return map_bundler_err(err, worker_req_id),
        };

        let created_at = Utc::now().timestamp_millis();
        if persist_export_audit_run(
            &mut conn,
            &ExportAuditRecord {
                id: &export_id,
                tenant_id: &tenant_id,
                project_id: &req.project_id,
                audience_mode: "SHARE_PRESENT",
                format: "CANVA_READY",
                file_name: &bundle.pptx_file_name,
                artifact_sha256: &bundle.pptx_sha256,
                byte_size: bundle.pptx_byte_size,
                external_cdn_refs_count: 0,
                qc_gate_status: &qc_gate_status,
                qc_override_acknowledged,
                plugin_status: "NOT_APPLICABLE",
                created_at,
            },
        )
        .is_err()
        {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Failed persisting Canva-Ready export audit receipt",
                worker_req_id,
            );
        }

        let download_url = format!(
            "/api/v1/export/canva-ready/{export_id}/download?projectId={}",
            percent_encode_query_value(req.project_id.trim())
        );

        ok_resp(
            CanvaReadyExportData {
                export_id,
                project_id: req.project_id,
                snapshot_id: req.snapshot_id,
                bundle,
                download_url: Some(download_url),
                qc_gate_status,
                qc_override_acknowledged,
                created_at,
            },
            worker_req_id,
        )
    })
    .await
}

fn read_canva_job_row(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    job_id: &str,
) -> Result<Option<CanvaImportJobDto>, rusqlite::Error> {
    conn.query_row(
        "SELECT id, project_id, idempotency_key, external_job_id, design_url, title,
                export_profile, artifact_sha256, attempt_count, next_poll_at, error_code,
                status, created_at, updated_at
         FROM canva_import_jobs
         WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![job_id.trim(), tenant_id.trim(), project_id.trim()],
        |r| {
            Ok(CanvaImportJobDto {
                id: r.get(0)?,
                project_id: r.get(1)?,
                idempotency_key: r.get(2)?,
                external_job_id: r.get(3)?,
                design_url: r.get(4)?,
                title: r.get(5)?,
                export_profile: r.get(6)?,
                artifact_sha256: r.get(7)?,
                attempt_count: r.get(8)?,
                next_poll_at: r.get(9)?,
                error_code: r.get(10)?,
                status: r.get(11)?,
                created_at: r.get(12)?,
                updated_at: r.get(13)?,
            })
        },
    )
    .optional()
}

fn find_canva_job_by_idempotency(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    idempotency_key: &str,
) -> Result<Option<CanvaImportJobDto>, rusqlite::Error> {
    conn.query_row(
        "SELECT id, project_id, idempotency_key, external_job_id, design_url, title,
                export_profile, artifact_sha256, attempt_count, next_poll_at, error_code,
                status, created_at, updated_at
         FROM canva_import_jobs
         WHERE tenant_id = ?1 AND project_id = ?2 AND idempotency_key = ?3",
        params![tenant_id.trim(), project_id.trim(), idempotency_key.trim()],
        |r| {
            Ok(CanvaImportJobDto {
                id: r.get(0)?,
                project_id: r.get(1)?,
                idempotency_key: r.get(2)?,
                external_job_id: r.get(3)?,
                design_url: r.get(4)?,
                title: r.get(5)?,
                export_profile: r.get(6)?,
                artifact_sha256: r.get(7)?,
                attempt_count: r.get(8)?,
                next_poll_at: r.get(9)?,
                error_code: r.get(10)?,
                status: r.get(11)?,
                created_at: r.get(12)?,
                updated_at: r.get(13)?,
            })
        },
    )
    .optional()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StagedFileReadError {
    SizeExceeded {
        actual_bytes: usize,
        limit_bytes: usize,
    },
    Unavailable,
}

fn read_staged_file_nofollow(
    path: &std::path::Path,
    max_bytes: usize,
) -> Result<Vec<u8>, StagedFileReadError> {
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = opts
        .open(path)
        .map_err(|_| StagedFileReadError::Unavailable)?;
    let meta = file
        .metadata()
        .map_err(|_| StagedFileReadError::Unavailable)?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        return Err(StagedFileReadError::Unavailable);
    }
    if meta.len() as usize > max_bytes {
        return Err(StagedFileReadError::SizeExceeded {
            actual_bytes: meta.len() as usize,
            limit_bytes: max_bytes,
        });
    }
    let mut buf = Vec::with_capacity(meta.len() as usize);
    file.read_to_end(&mut buf)
        .map_err(|_| StagedFileReadError::Unavailable)?;
    if buf.len() > max_bytes {
        return Err(StagedFileReadError::SizeExceeded {
            actual_bytes: buf.len(),
            limit_bytes: max_bytes,
        });
    }
    Ok(buf)
}

fn load_staged_canva_pptx_bytes(
    conn: &rusqlite::Connection,
    workspace_root: &std::path::Path,
    tenant_id: &str,
    project_id: &str,
    artifact_sha256: &str,
) -> Result<Option<Vec<u8>>, StagedFileReadError> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT id, file_name
             FROM export_bundle_runs
             WHERE tenant_id = ?1
               AND project_id = ?2
               AND format = 'CANVA_READY'
               AND artifact_sha256 = ?3
             ORDER BY created_at DESC
             LIMIT 1",
            params![tenant_id.trim(), project_id.trim(), artifact_sha256.trim()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten();
    let Some((export_id, file_name)) = row else {
        return Ok(None);
    };
    if Uuid::parse_str(export_id.trim()).is_err()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
    {
        return Ok(None);
    }
    let staged_path = workspace_root
        .join(".cowok-design")
        .join("exports")
        .join("canva-ready")
        .join(export_id.trim())
        .join(file_name.trim());
    let bytes = match read_staged_file_nofollow(&staged_path, MAX_BUNDLE_BYTES) {
        Ok(b) => b,
        Err(StagedFileReadError::SizeExceeded {
            actual_bytes,
            limit_bytes,
        }) => {
            return Err(StagedFileReadError::SizeExceeded {
                actual_bytes,
                limit_bytes,
            });
        }
        Err(StagedFileReadError::Unavailable) => return Ok(None),
    };
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let actual_sha: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if actual_sha.eq_ignore_ascii_case(artifact_sha256.trim()) {
        Ok(Some(bytes))
    } else {
        Ok(None)
    }
}

const CANVA_TOKEN_EXPIRY_SKEW_MS: i64 = 60_000;

async fn refresh_canva_tokens_via_client(
    client: &AirgapGuardedCanvaClient,
    vault: &VaultStore,
    tenant_id: &str,
    current: &CanvaOAuthTokens,
) -> Result<CanvaOAuthTokens, CanvaHttpError> {
    let Some(refresh_tok) = current
        .refresh_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return Err(CanvaHttpError::UpstreamStatus {
            status: 401,
            message: "No refresh_token available for Canva OAuth refresh".to_string(),
        });
    };
    let client_clone = client.clone();
    refresh_canva_token_single_flight(vault, tenant_id, current.token_epoch, move || async move {
        client_clone
            .refresh_oauth_token(&refresh_tok)
            .await
            .map_err(|err| match err {
                CanvaHttpError::AirgappedBlocked => HarnessError::ValidationFailed {
                    reason: "AIRGAPPED_MODE_BLOCKED".to_string(),
                },
                CanvaHttpError::RateLimited { retry_after_secs } => {
                    HarnessError::ValidationFailed {
                        reason: format!("CANVA_RATE_LIMITED_429:{retry_after_secs}"),
                    }
                }
                CanvaHttpError::UpstreamStatus { status, message } => {
                    HarnessError::ValidationFailed {
                        reason: format!("CANVA_UPSTREAM_{status}:{message}"),
                    }
                }
                other => HarnessError::ValidationFailed {
                    reason: format!("CANVA_REFRESH_FAILED:{other:?}"),
                },
            })
    })
    .await
    .map_err(|e| {
        let msg = e.to_string();
        if msg.contains("AIRGAPPED_MODE_BLOCKED") {
            CanvaHttpError::AirgappedBlocked
        } else if let Some(rest) = msg.split("CANVA_RATE_LIMITED_429:").nth(1) {
            let secs = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(5);
            CanvaHttpError::RateLimited {
                retry_after_secs: secs,
            }
        } else {
            CanvaHttpError::Transport(redact_canva_secrets(&msg, &[]))
        }
    })
}

async fn handle_get_canva_ready_download(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    AxumPath(export_id): AxumPath<String>,
    Query(query): Query<CanvaJobStatusQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if Uuid::parse_str(export_id.trim()).is_err() {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "exportId must be a valid UUID",
            request_id,
        );
    }
    let worker_req_id = request_id.clone();
    match tokio::task::spawn_blocking(move || {
        let tenant_id = match resolve_tenant_for_project(
            &state,
            &query.project_id,
            &headers,
            &verified,
            &worker_req_id,
        ) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
        let conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    worker_req_id,
                );
            }
        };
        let file_name: Option<String> = conn
            .query_row(
                "SELECT file_name
                 FROM export_bundle_runs
                 WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3 AND format = 'CANVA_READY'",
                params![export_id.trim(), tenant_id.trim(), query.project_id.trim()],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        let Some(file_name) = file_name else {
            return err_resp(
                StatusCode::NOT_FOUND,
                "EXPORT_NOT_FOUND",
                "Canva-Ready export artifact not found",
                worker_req_id,
            );
        };
        if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
            return err_resp(
                StatusCode::NOT_FOUND,
                "EXPORT_NOT_FOUND",
                "Canva-Ready export artifact not found",
                worker_req_id,
            );
        }
        let staged_path = state
            .registry
            .pool()
            .workspace_root()
            .join(".cowok-design")
            .join("exports")
            .join("canva-ready")
            .join(export_id.trim())
            .join(file_name.trim());
        let Ok(bytes) = read_staged_file_nofollow(&staged_path, CANVA_MAX_PPTX_BYTES) else {
            return err_resp(
                StatusCode::NOT_FOUND,
                "EXPORT_NOT_FOUND",
                "Canva-Ready staged artifact unavailable",
                worker_req_id,
            );
        };
        let safe_disp_name: String = file_name
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
            .collect();
        let disp = if safe_disp_name.is_empty() {
            "canva-ready.pptx".to_string()
        } else {
            safe_disp_name
        };
        (
            StatusCode::OK,
            [
                (
                    header::CONTENT_TYPE,
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                        .to_string(),
                ),
                (
                    header::CONTENT_DISPOSITION,
                    format!("attachment; filename=\"{disp}\""),
                ),
            ],
            bytes,
        )
            .into_response()
    })
    .await
    {
        Ok(resp) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "EXPORT_WORKER_FAILED",
            "Canva-Ready download worker failed",
            request_id,
        ),
    }
}

async fn handle_post_canva_connect_import(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_export_role(&verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_MULTI_EXPORT_HTTP_BODY_BYTES {
        return map_bundler_err(
            ExportBundlerError::AssetSizeExceeded {
                actual_bytes: body.len(),
                limit_bytes: MAX_BUNDLE_BYTES,
            },
            request_id,
        );
    }
    let req: CanvaConnectImportRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid Canva Connect import payload",
                request_id,
            );
        }
    };
    if req.idempotency_key.trim().len() < 8
        || req.artifact_sha256.trim().len() != 64
        || !req
            .artifact_sha256
            .trim()
            .chars()
            .all(|c| c.is_ascii_hexdigit())
    {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "idempotencyKey (>=8 chars) and 64-hex artifactSha256 are required",
            request_id,
        );
    }

    let safe_title = sanitize_external_design_label(&req.title);

    // Phase 1: Synchronous SQLite + Air-Gapped guard check (no Connection across .await)
    let prep = {
        let tenant_id = match resolve_tenant_for_project(
            &state,
            &req.project_id,
            &headers,
            &verified,
            &request_id,
        ) {
            Ok(t) => t,
            Err(resp) => return resp,
        };

        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    request_id,
                );
            }
        };
        if ensure_v36_tables(&mut conn).is_err() {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage schema unavailable",
                request_id,
            );
        }

        let plugin_enabled = is_canva_connect_plugin_enabled(&conn, &tenant_id, &req.project_id);
        if is_airgapped_mode() {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva Connect cloud push is locked while COWOK_AIRGAPPED=1. Use Tier 1 Canva-Ready local export instead.",
                request_id,
            );
        }
        if !plugin_enabled {
            return err_resp(
                StatusCode::FORBIDDEN,
                "CANVA_CONNECT_PLUGIN_DISABLED",
                "Canva Connect Push extension is disabled. Enable it or use Tier 1 Canva-Ready local export.",
                request_id,
            );
        }

        match find_canva_job_by_idempotency(
            &conn,
            &tenant_id,
            &req.project_id,
            &req.idempotency_key,
        ) {
            Ok(Some(existing)) => {
                if !existing
                    .artifact_sha256
                    .eq_ignore_ascii_case(req.artifact_sha256.trim())
                {
                    return err_resp(
                        StatusCode::CONFLICT,
                        "CANVA_IDEMPOTENCY_KEY_MISMATCH",
                        "idempotencyKey was already used with a different artifactSha256",
                        request_id,
                    );
                }
                if matches!(
                    existing.status.as_str(),
                    "completed" | "polling" | "uploading"
                ) {
                    return ok_resp(existing, request_id);
                }
                if existing.status == "failed_terminal"
                    || existing.attempt_count >= CANVA_MAX_POLL_ATTEMPTS
                {
                    return err_resp(
                        StatusCode::CONFLICT,
                        "CANVA_JOB_TERMINAL",
                        "Canva import job reached terminal state or maximum retry attempts.",
                        request_id,
                    );
                }
            }
            Ok(None) => {}
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Unable to check Canva import idempotency ledger",
                    request_id,
                );
            }
        }

        let staged_pptx_bytes = match load_staged_canva_pptx_bytes(
            &conn,
            state.registry.pool().workspace_root(),
            &tenant_id,
            &req.project_id,
            &req.artifact_sha256,
        ) {
            Ok(bytes) => bytes,
            Err(StagedFileReadError::SizeExceeded {
                actual_bytes,
                limit_bytes,
            }) => {
                return map_bundler_err(
                    ExportBundlerError::AssetSizeExceeded {
                        actual_bytes,
                        limit_bytes,
                    },
                    request_id,
                );
            }
            Err(StagedFileReadError::Unavailable) => None,
        };

        (tenant_id, plugin_enabled, staged_pptx_bytes)
    };

    let (tenant_id, plugin_enabled, staged_pptx_bytes) = prep;

    // Load OAuth tokens inside spawn_blocking so Vault Argon2/AES does not block Tokio executor
    let vault = VaultStore::from_workspace_root(state.registry.pool().workspace_root());
    let vault_for_load = vault.clone();
    let tid_vault = tenant_id.clone();
    let mut oauth_tokens = match tokio::task::spawn_blocking(move || {
        load_canva_oauth_tokens(&vault_for_load, &tid_vault)
    })
    .await
    {
        Ok(Ok(Some(tok))) => tok,
        Ok(Ok(None)) => {
            return err_resp(
                StatusCode::UNAUTHORIZED,
                "CANVA_OAUTH_REQUIRED",
                "Canva Connect OAuth authorization is required before pushing designs.",
                request_id,
            );
        }
        Ok(Err(e)) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "VAULT_READ_FAILED",
                &redact_canva_secrets(&e, &[]),
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "VAULT_READ_FAILED",
                "Vault read worker failed",
                request_id,
            );
        }
    };

    // Persist initial/retried attempt ONCE (`attempt_count = 1` on insert, `+ 1` on retry)
    let mut job = {
        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    request_id,
                );
            }
        };
        let job_id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        let insert_res = retry_on_busy("insert_canva_import_job", || {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            tx.execute(
                "INSERT INTO canva_import_jobs (
                    id, tenant_id, project_id, idempotency_key, external_job_id, design_url,
                    title, export_profile, artifact_sha256, attempt_count, next_poll_at,
                    error_code, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, ?7, 1, ?8, NULL, 'uploading', ?8, ?8)
                 ON CONFLICT(tenant_id, project_id, idempotency_key) DO UPDATE SET
                    status = 'uploading',
                    attempt_count = canva_import_jobs.attempt_count + 1,
                    error_code = NULL,
                    updated_at = excluded.updated_at",
                params![
                    &job_id,
                    tenant_id.trim(),
                    req.project_id.trim(),
                    req.idempotency_key.trim(),
                    &safe_title,
                    req.export_profile.trim(),
                    req.artifact_sha256.trim(),
                    now
                ],
            )?;
            tx.commit()?;
            Ok(())
        });

        if insert_res.is_err() {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Failed persisting Canva import job",
                request_id,
            );
        }

        match find_canva_job_by_idempotency(
            &conn,
            &tenant_id,
            &req.project_id,
            &req.idempotency_key,
        ) {
            Ok(Some(row)) => row,
            _ => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Failed loading persisted Canva import job",
                    request_id,
                );
            }
        }
    };

    // Phase 2: Air-Gapped-guarded outbound Canva Connect HTTP call
    let client = match AirgapGuardedCanvaClient::new(plugin_enabled, None) {
        Ok(c) => c,
        Err(CanvaHttpError::AirgappedBlocked) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva Connect cloud push is locked while COWOK_AIRGAPPED=1.",
                request_id,
            );
        }
        Err(CanvaHttpError::PluginDisabled) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "CANVA_CONNECT_PLUGIN_DISABLED",
                "Canva Connect Push extension is disabled.",
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::BAD_GATEWAY,
                "CANVA_CLIENT_INIT_FAILED",
                "Unable to initialize Canva Connect client",
                request_id,
            );
        }
    };

    if oauth_tokens.expires_at_ms
        <= Utc::now()
            .timestamp_millis()
            .saturating_add(CANVA_TOKEN_EXPIRY_SKEW_MS)
        && oauth_tokens
            .refresh_token
            .as_deref()
            .is_some_and(|rt| !rt.trim().is_empty())
    {
        match refresh_canva_tokens_via_client(&client, &vault, &tenant_id, &oauth_tokens).await {
            Ok(fresh) => oauth_tokens = fresh,
            Err(CanvaHttpError::AirgappedBlocked) => {
                return err_resp(
                    StatusCode::FORBIDDEN,
                    "AIRGAPPED_MODE_BLOCKED",
                    "Canva Connect cloud push is locked while COWOK_AIRGAPPED=1.",
                    request_id,
                );
            }
            Err(_) => {}
        }
    }

    let mut access_token = Zeroizing::new(oauth_tokens.access_token.clone());
    let mut submit_res = client
        .submit_import(
            &access_token,
            &job.title,
            &job.idempotency_key,
            &job.artifact_sha256,
            staged_pptx_bytes.as_deref(),
        )
        .await;

    if matches!(
        submit_res,
        Err(CanvaHttpError::UpstreamStatus { status: 401, .. })
    ) && oauth_tokens
        .refresh_token
        .as_deref()
        .is_some_and(|rt| !rt.trim().is_empty())
    {
        if let Ok(fresh) =
            refresh_canva_tokens_via_client(&client, &vault, &tenant_id, &oauth_tokens).await
        {
            access_token = Zeroizing::new(fresh.access_token.clone());
            submit_res = client
                .submit_import(
                    &access_token,
                    &job.title,
                    &job.idempotency_key,
                    &job.artifact_sha256,
                    staged_pptx_bytes.as_deref(),
                )
                .await;
        }
    }

    // Phase 3: Persist updated status atomically via TransactionBehavior::Immediate (fail-closed)
    let now = Utc::now().timestamp_millis();
    match submit_res {
        Ok(ext) => {
            let next_status = match ext.status.to_ascii_lowercase().as_str() {
                "completed" | "success" => "completed",
                "failed" | "failed_terminal" => "failed_terminal",
                _ => "polling",
            };
            job.external_job_id = Some(ext.job_id.clone());
            job.design_url = sanitize_https_design_url(ext.design_url.as_deref());
            job.status = next_status.to_string();
            job.updated_at = now;
        }
        Err(CanvaHttpError::RateLimited { retry_after_secs }) => {
            let next_status = if job.attempt_count >= CANVA_MAX_POLL_ATTEMPTS {
                "failed_terminal"
            } else {
                "failed_retryable"
            };
            job.next_poll_at = now + (retry_after_secs as i64) * 1000;
            job.error_code = Some("CANVA_RATE_LIMITED_429".to_string());
            job.status = next_status.to_string();
            job.updated_at = now;
        }
        Err(CanvaHttpError::AirgappedBlocked) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva Connect cloud push is locked while COWOK_AIRGAPPED=1.",
                request_id,
            );
        }
        Err(err) => {
            let next_status = if job.attempt_count >= CANVA_MAX_POLL_ATTEMPTS {
                "failed_terminal"
            } else {
                "failed_retryable"
            };
            job.next_poll_at =
                now + (parse_retry_after_seconds(None, job.attempt_count as u32) as i64) * 1000;
            job.error_code = Some(match err {
                CanvaHttpError::UpstreamStatus { status, .. } => format!("CANVA_UPSTREAM_{status}"),
                _ => "CANVA_TRANSPORT_ERROR".to_string(),
            });
            job.status = next_status.to_string();
            job.updated_at = now;
        }
    }

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage unavailable while persisting Canva import job status",
                request_id,
            );
        }
    };
    if retry_on_busy("update_canva_import_job", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE canva_import_jobs
             SET external_job_id = ?1,
                 design_url = ?2,
                 attempt_count = ?3,
                 next_poll_at = ?4,
                 error_code = ?5,
                 status = ?6,
                 updated_at = ?7
             WHERE id = ?8 AND tenant_id = ?9",
            params![
                &job.external_job_id,
                &job.design_url,
                job.attempt_count,
                job.next_poll_at,
                &job.error_code,
                &job.status,
                job.updated_at,
                &job.id,
                tenant_id.trim(),
            ],
        )?;
        tx.commit()?;
        Ok(())
    })
    .is_err()
    {
        return err_resp(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            "Failed persisting Canva import job state",
            request_id,
        );
    }

    ok_resp(job, request_id)
}

async fn handle_get_canva_job_status(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    AxumPath(job_id): AxumPath<String>,
    Query(query): Query<CanvaJobStatusQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &query.project_id,
        &headers,
        &verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };

    let (mut job, plugin_enabled) = {
        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    request_id,
                );
            }
        };
        if ensure_v36_tables(&mut conn).is_err() {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Unable to initialize Canva job storage",
                request_id,
            );
        }
        let plugin_enabled = is_canva_connect_plugin_enabled(&conn, &tenant_id, &query.project_id);
        let job = match read_canva_job_row(&conn, &tenant_id, &query.project_id, &job_id) {
            Ok(Some(job)) => job,
            Ok(None) => {
                return err_resp(
                    StatusCode::NOT_FOUND,
                    "CANVA_JOB_NOT_FOUND",
                    "Canva import job not found",
                    request_id,
                );
            }
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Unable to read Canva job status",
                    request_id,
                );
            }
        };
        (job, plugin_enabled)
    };

    let now = Utc::now().timestamp_millis();
    if job.status == "polling" && now >= job.next_poll_at && !is_airgapped_mode() && plugin_enabled
    {
        if let Some(ext_id) = job.external_job_id.clone() {
            let vault = VaultStore::from_workspace_root(state.registry.pool().workspace_root());
            let vault_for_load = vault.clone();
            let tid_vault = tenant_id.clone();
            if let Ok(Ok(Some(mut tok))) = tokio::task::spawn_blocking(move || {
                load_canva_oauth_tokens(&vault_for_load, &tid_vault)
            })
            .await
            {
                if let Ok(client) = AirgapGuardedCanvaClient::new(plugin_enabled, None) {
                    if tok.expires_at_ms
                        <= Utc::now()
                            .timestamp_millis()
                            .saturating_add(CANVA_TOKEN_EXPIRY_SKEW_MS)
                        && tok
                            .refresh_token
                            .as_deref()
                            .is_some_and(|rt| !rt.trim().is_empty())
                    {
                        if let Ok(fresh) =
                            refresh_canva_tokens_via_client(&client, &vault, &tenant_id, &tok).await
                        {
                            tok = fresh;
                        }
                    }
                    let mut poll_res = client.poll_import_job(&tok.access_token, &ext_id).await;
                    if matches!(
                        poll_res,
                        Err(CanvaHttpError::UpstreamStatus { status: 401, .. })
                    ) && tok
                        .refresh_token
                        .as_deref()
                        .is_some_and(|rt| !rt.trim().is_empty())
                    {
                        if let Ok(fresh) =
                            refresh_canva_tokens_via_client(&client, &vault, &tenant_id, &tok).await
                        {
                            tok = fresh;
                            poll_res = client.poll_import_job(&tok.access_token, &ext_id).await;
                        }
                    }
                    let poll_now = Utc::now().timestamp_millis();
                    match poll_res {
                        Ok(ext) => {
                            let next_status = match ext.status.to_ascii_lowercase().as_str() {
                                "completed" | "success" => "completed",
                                "failed" | "failed_terminal" => "failed_terminal",
                                _ => "polling",
                            };
                            job.design_url = sanitize_https_design_url(ext.design_url.as_deref())
                                .or(job.design_url);
                            job.status = next_status.to_string();
                            if next_status == "polling" {
                                job.next_poll_at = poll_now
                                    + (parse_retry_after_seconds(None, job.attempt_count as u32)
                                        as i64)
                                        * 1000;
                            } else {
                                job.error_code = None;
                            }
                            job.updated_at = poll_now;
                        }
                        Err(CanvaHttpError::RateLimited { retry_after_secs }) => {
                            job.attempt_count += 1;
                            job.status = if job.attempt_count >= CANVA_MAX_POLL_ATTEMPTS {
                                "failed_terminal".to_string()
                            } else {
                                "failed_retryable".to_string()
                            };
                            job.next_poll_at = poll_now + (retry_after_secs as i64) * 1000;
                            job.error_code = Some("CANVA_RATE_LIMITED_429".to_string());
                            job.updated_at = poll_now;
                        }
                        Err(err) => {
                            job.attempt_count += 1;
                            job.status = if job.attempt_count >= CANVA_MAX_POLL_ATTEMPTS {
                                "failed_terminal".to_string()
                            } else {
                                "failed_retryable".to_string()
                            };
                            job.next_poll_at = poll_now
                                + (parse_retry_after_seconds(None, job.attempt_count as u32)
                                    as i64)
                                    * 1000;
                            job.error_code = Some(match err {
                                CanvaHttpError::UpstreamStatus { status, .. } => {
                                    format!("CANVA_UPSTREAM_{status}")
                                }
                                _ => "CANVA_TRANSPORT_ERROR".to_string(),
                            });
                            job.updated_at = poll_now;
                        }
                    }

                    let mut conn = match state.registry.pool().connection() {
                        Ok(c) => c,
                        Err(_) => {
                            return err_resp(
                                StatusCode::SERVICE_UNAVAILABLE,
                                "STORAGE_BUSY",
                                "Storage unavailable while persisting Canva poll result",
                                request_id,
                            );
                        }
                    };
                    if retry_on_busy("poll_update_canva_import_job", || {
                        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
                        tx.execute(
                            "UPDATE canva_import_jobs
                             SET design_url = ?1,
                                 attempt_count = ?2,
                                 next_poll_at = ?3,
                                 error_code = ?4,
                                 status = ?5,
                                 updated_at = ?6
                             WHERE id = ?7 AND tenant_id = ?8",
                            params![
                                &job.design_url,
                                job.attempt_count,
                                job.next_poll_at,
                                &job.error_code,
                                &job.status,
                                job.updated_at,
                                &job.id,
                                tenant_id.trim(),
                            ],
                        )?;
                        tx.commit()?;
                        Ok(())
                    })
                    .is_err()
                    {
                        return err_resp(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "STORAGE_BUSY",
                            "Failed persisting polled Canva job state",
                            request_id,
                        );
                    }
                }
            }
        }
    }

    ok_resp(job, request_id)
}

fn spawn_bounded_oauth_loopback_listener(state: DaemonAppState, listener: TcpListener) {
    if listener.set_nonblocking(true).is_err() {
        return;
    }
    let Ok(tokio_listener) = tokio::net::TcpListener::from_std(listener) else {
        return;
    };
    tokio::spawn(async move {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
        let mut probe_count = 0usize;
        loop {
            let now = tokio::time::Instant::now();
            if now >= deadline || probe_count >= 32 {
                return;
            }
            let remaining = deadline.saturating_duration_since(now);
            let Ok(Ok((mut stream, _))) =
                tokio::time::timeout(remaining, tokio_listener.accept()).await
            else {
                return;
            };
            let mut buf = [0u8; 4096];
            let Ok(Ok(n)) =
                tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await
            else {
                probe_count += 1;
                continue;
            };
            if n == 0 {
                probe_count += 1;
                continue;
            }
            let req_str = String::from_utf8_lossy(&buf[..n]);
            let first_line = req_str.lines().next().unwrap_or("");
            let target = first_line.split_whitespace().nth(1).unwrap_or("");
            let path = target.split_once('?').map(|(p, _)| p).unwrap_or(target);
            if path != "/oauth/canva/callback" {
                let not_found_body = "<!doctype html><html><body><p>Not Found</p></body></html>";
                let not_found_resp = format!(
                    "HTTP/1.1 404 Not Found\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    not_found_body.len(),
                    not_found_body
                );
                let _ = stream.write_all(not_found_resp.as_bytes()).await;
                probe_count += 1;
                continue;
            }

            let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
            let mut state_val = String::new();
            let mut code_val = String::new();
            for pair in query.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if k == "state" {
                        state_val = percent_decode_query_value(v);
                    } else if k == "code" {
                        code_val = percent_decode_query_value(v);
                    }
                }
            }

            let (status_line, body) = if code_val.trim().is_empty() || state_val.trim().is_empty() {
                (
                    "400 Bad Request",
                    "<!doctype html><html><body><p>Invalid or missing OAuth code/state parameter.</p></body></html>",
                )
            } else {
                match peek_pending_canva_oauth_by_state(&state_val) {
                    Err(_) => (
                        "400 Bad Request",
                        "<!doctype html><html><body><p>Invalid or expired OAuth callback state.</p></body></html>",
                    ),
                    Ok(peeked) => {
                        let guard_ok = {
                            let conn_res = state.registry.pool().connection();
                            !is_airgapped_mode()
                                && conn_res.is_ok_and(|conn| {
                                    is_canva_connect_plugin_enabled(
                                        &conn,
                                        &peeked.tenant_id,
                                        &peeked.project_id,
                                    )
                                })
                        };
                        if !guard_ok {
                            (
                                "403 Forbidden",
                                "<!doctype html><html><body><p>Canva Connect is disabled or blocked in Air-Gapped mode.</p></body></html>",
                            )
                        } else {
                            match take_pending_canva_oauth_by_state(&state_val) {
                                Err(_) => (
                                    "400 Bad Request",
                                    "<!doctype html><html><body><p>Invalid or expired OAuth callback state.</p></body></html>",
                                ),
                                Ok(pending) => {
                                    if let Ok(client) = AirgapGuardedCanvaClient::new(true, None) {
                                        match client
                                            .exchange_oauth_code(
                                                code_val.trim(),
                                                &pending.code_verifier,
                                                &pending.redirect_uri,
                                            )
                                            .await
                                        {
                                            Ok(mut tokens) => {
                                                let vault = VaultStore::from_workspace_root(
                                                    state.registry.pool().workspace_root(),
                                                );
                                                let tid = pending.tenant_id.clone();
                                                let lock = canva_refresh_mutex_for_tenant(&tid);
                                                let _vault_guard = lock.lock().await;
                                                let stored = tokio::task::spawn_blocking(move || {
                                                    let prev_epoch =
                                                        load_canva_oauth_tokens(&vault, &tid)
                                                            .ok()
                                                            .flatten()
                                                            .map(|t| t.token_epoch)
                                                            .unwrap_or(0);
                                                    tokens.token_epoch =
                                                        prev_epoch.saturating_add(1);
                                                    store_canva_oauth_tokens(&vault, &tid, &tokens)
                                                })
                                                .await;
                                                if matches!(stored, Ok(Ok(_))) {
                                                    (
                                                        "200 OK",
                                                        "<!doctype html><html><body><p>Canva authorization connected and encrypted into Vault. You may return to Cowok Design.</p></body></html>",
                                                    )
                                                } else {
                                                    (
                                                        "500 Internal Server Error",
                                                        "<!doctype html><html><body><p>Failed persisting Canva OAuth tokens in 0o600 Vault.</p></body></html>",
                                                    )
                                                }
                                            }
                                            Err(_) => (
                                                "502 Bad Gateway",
                                                "<!doctype html><html><body><p>Failed exchanging Canva OAuth authorization code.</p></body></html>",
                                            ),
                                        }
                                    } else {
                                        (
                                            "403 Forbidden",
                                            "<!doctype html><html><body><p>Unable to initialize Canva Connect OAuth client.</p></body></html>",
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            };

            let resp = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }
    });
}

async fn handle_post_canva_oauth_start(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_export_role(&verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_MULTI_EXPORT_HTTP_BODY_BYTES {
        return map_bundler_err(
            ExportBundlerError::AssetSizeExceeded {
                actual_bytes: body.len(),
                limit_bytes: MAX_BUNDLE_BYTES,
            },
            request_id,
        );
    }
    let req: CanvaOAuthStartRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid Canva OAuth start payload",
                request_id,
            );
        }
    };
    let tenant_id =
        match resolve_tenant_for_project(&state, &req.project_id, &headers, &verified, &request_id)
        {
            Ok(t) => t,
            Err(resp) => return resp,
        };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                request_id,
            );
        }
    };
    if is_airgapped_mode() {
        return err_resp(
            StatusCode::FORBIDDEN,
            "AIRGAPPED_MODE_BLOCKED",
            "Canva OAuth flow is blocked in Air-Gapped mode.",
            request_id,
        );
    }
    if !is_canva_connect_plugin_enabled(&conn, &tenant_id, &req.project_id) {
        return err_resp(
            StatusCode::FORBIDDEN,
            "CANVA_CONNECT_PLUGIN_DISABLED",
            "Canva Connect Push extension is disabled.",
            request_id,
        );
    }

    let pkce = generate_pkce_challenge();
    let redirect_uri = if req.headless_manual_fallback {
        "urn:ietf:wg:oauth:2.0:oob".to_string()
    } else {
        match bind_rfc8252_ephemeral_loopback() {
            Ok((listener, port)) => {
                spawn_bounded_oauth_loopback_listener(state.clone(), listener);
                format!("http://127.0.0.1:{port}/oauth/canva/callback")
            }
            Err(err) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "OAUTH_LOOPBACK_BIND_FAILED",
                    &format!("Failed to bind RFC 8252 loopback callback listener: {err}"),
                    request_id,
                );
            }
        }
    };

    let client_id = std::env::var("COWOK_CANVA_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "cowok-design-canva-connect".to_string());

    store_pending_canva_oauth(
        pkce.state.clone(),
        PendingOAuthEntry {
            code_verifier: pkce.code_verifier.clone(),
            tenant_id,
            project_id: req.project_id.trim().to_string(),
            redirect_uri: redirect_uri.clone(),
            expires_at_ms: Utc::now().timestamp_millis() + OAUTH_PENDING_TTL_MS,
        },
    );

    let authorize_url = format!(
        "{CANVA_OAUTH_AUTHORIZE_URL}?response_type=code&client_id={}&scope={}&code_challenge={}&code_challenge_method=S256&state={}&redirect_uri={}",
        percent_encode_query_value(&client_id),
        percent_encode_query_value(CANVA_OAUTH_SCOPE),
        percent_encode_query_value(&pkce.code_challenge),
        percent_encode_query_value(&pkce.state),
        percent_encode_query_value(&redirect_uri),
    );

    ok_resp(
        CanvaOAuthStartData {
            authorize_url,
            redirect_uri,
            state: pkce.state,
            code_challenge_method: "S256".to_string(),
            manual_code_paste_supported: true,
        },
        request_id,
    )
}

async fn handle_post_canva_oauth_exchange(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_export_role(&verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_MULTI_EXPORT_HTTP_BODY_BYTES {
        return map_bundler_err(
            ExportBundlerError::AssetSizeExceeded {
                actual_bytes: body.len(),
                limit_bytes: MAX_BUNDLE_BYTES,
            },
            request_id,
        );
    }
    let req: CanvaOAuthExchangeRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid Canva OAuth exchange payload",
                request_id,
            );
        }
    };
    if req.code.trim().is_empty() || req.state.trim().is_empty() {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "OAuth code and state are required",
            request_id,
        );
    }

    let (tenant_id, plugin_enabled) = {
        let tenant_id = match resolve_tenant_for_project(
            &state,
            &req.project_id,
            &headers,
            &verified,
            &request_id,
        ) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
        let conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(_) => {
                return err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    request_id,
                );
            }
        };
        if is_airgapped_mode() {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva OAuth exchange is blocked in Air-Gapped mode.",
                request_id,
            );
        }
        let plugin_enabled = is_canva_connect_plugin_enabled(&conn, &tenant_id, &req.project_id);
        if !plugin_enabled {
            return err_resp(
                StatusCode::FORBIDDEN,
                "CANVA_CONNECT_PLUGIN_DISABLED",
                "Canva Connect Push extension is disabled.",
                request_id,
            );
        }
        (tenant_id, plugin_enabled)
    };

    let pending = match take_pending_canva_oauth(&tenant_id, &req.project_id, &req.state) {
        Ok(p) => p,
        Err("OAUTH_STATE_TENANT_MISMATCH") => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "OAUTH_STATE_TENANT_MISMATCH",
                "OAuth state does not belong to this tenant/project.",
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "OAUTH_STATE_CSRF_MISMATCH",
                "Invalid or expired OAuth state parameter.",
                request_id,
            );
        }
    };

    let client = match AirgapGuardedCanvaClient::new(plugin_enabled, None) {
        Ok(c) => c,
        Err(CanvaHttpError::AirgappedBlocked) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva OAuth exchange is blocked in Air-Gapped mode.",
                request_id,
            );
        }
        Err(CanvaHttpError::PluginDisabled) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "CANVA_CONNECT_PLUGIN_DISABLED",
                "Canva Connect Push extension is disabled.",
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::BAD_GATEWAY,
                "CANVA_CLIENT_INIT_FAILED",
                "Unable to initialize Canva Connect client",
                request_id,
            );
        }
    };

    let mut tokens = match client
        .exchange_oauth_code(&req.code, &pending.code_verifier, &pending.redirect_uri)
        .await
    {
        Ok(t) => t,
        Err(CanvaHttpError::AirgappedBlocked) => {
            return err_resp(
                StatusCode::FORBIDDEN,
                "AIRGAPPED_MODE_BLOCKED",
                "Canva OAuth exchange is blocked in Air-Gapped mode.",
                request_id,
            );
        }
        Err(CanvaHttpError::RateLimited { .. }) => {
            return err_resp(
                StatusCode::TOO_MANY_REQUESTS,
                "CANVA_RATE_LIMITED_429",
                "Canva OAuth token endpoint rate limited; retry shortly.",
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::BAD_GATEWAY,
                "CANVA_OAUTH_EXCHANGE_FAILED",
                "Failed exchanging Canva OAuth authorization code",
                request_id,
            );
        }
    };

    let vault = VaultStore::from_workspace_root(state.registry.pool().workspace_root());
    let tid_store = tenant_id.clone();
    let expires_at_ms = tokens.expires_at_ms;
    let lock = canva_refresh_mutex_for_tenant(&tenant_id);
    let _vault_guard = lock.lock().await;
    match tokio::task::spawn_blocking(move || {
        let prev_epoch = load_canva_oauth_tokens(&vault, &tid_store)
            .ok()
            .flatten()
            .map(|t| t.token_epoch)
            .unwrap_or(0);
        tokens.token_epoch = prev_epoch.saturating_add(1);
        store_canva_oauth_tokens(&vault, &tid_store, &tokens)
    })
    .await
    {
        Ok(Ok(_)) => ok_resp(
            CanvaOAuthExchangeData {
                connected: true,
                expires_at_ms,
            },
            request_id,
        ),
        _ => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "VAULT_WRITE_FAILED",
            "Failed storing Canva OAuth credentials in 0o600 Vault",
            request_id,
        ),
    }
}

pub fn multi_tool_export_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/export/figma-scene", post(handle_post_figma_scene))
        .route("/api/v1/export/canva-ready", post(handle_post_canva_ready))
        .route(
            "/api/v1/export/canva-ready/:export_id/download",
            get(handle_get_canva_ready_download),
        )
        .route(
            "/api/v1/connectors/canva/import",
            post(handle_post_canva_connect_import),
        )
        .route(
            "/api/v1/connectors/canva/jobs/:job_id",
            get(handle_get_canva_job_status),
        )
        .route(
            "/api/v1/connectors/canva/oauth/start",
            post(handle_post_canva_oauth_start),
        )
        .route(
            "/api/v1/connectors/canva/oauth/exchange",
            post(handle_post_canva_oauth_exchange),
        )
        .layer(DefaultBodyLimit::max(MAX_MULTI_EXPORT_HTTP_BODY_BYTES))
}
