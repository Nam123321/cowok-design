// @story 16.5
// @implements AC-01, AC-02, AC-05 (SuperAdmin Executive Analytics, Activity Heartbeat Ingest & Zero-PII k>=5 Aggregation)
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::Arc;

use axum::{
    body::Bytes,
    extract::{Extension, Query, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::Response,
};
use chrono::{DateTime, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use spec_registry::SqlitePool;
use uuid::Uuid;

use crate::routes::cloud_admin::{
    extract_client_ip, extract_request_id, json_err, json_ok, map_auth_err, rate_limited_response,
    K_ANONYMITY_MIN,
};
use crate::routes::cloud_admin_auth::{
    require_admin_role, scrub_json_server_pii, verify_admin_session_from_headers, CloudAdminRole,
    IngestRateLimiter,
};
use crate::routes::orchestrator::shared_write_actor_for_pool;
use crate::routes::DaemonAppState;
use crate::support_edge::{
    enqueue_telemetry_event_for_tenant, get_telemetry_preferences_for_tenant_with_env,
    get_telemetry_preferences_with_env, scrub_zero_pii, EnqueueTelemetryInput,
    EnqueueTelemetryResult, TelemetryEnvOverride,
};

const MAX_HEARTBEAT_BODY_BYTES: usize = 64 * 1024;
const MS_PER_HOUR: i64 = 3_600_000;
const MS_PER_DAY: i64 = 86_400_000;
const MAX_FUTURE_SKEW_MS: i64 = 5 * 60 * 1_000;
const MAX_ROLLUP_TURNS: i64 = 10_000;
const MAX_ROLLUP_LATENCY_MS: i64 = 600_000;
const MAX_HOST_CLIENT_LEN: usize = 48;
const SINGLE_TRANSACTION_COUNT: i64 = 1;
const ZERO_ACTIVE_DURATION_MS: i64 = 0;
const ZERO_SESSIONS_COUNT: i64 = 0;
const DEFAULT_HOST_CLIENT: &str = "daemon";
const DAEMON_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

const ALLOWED_HEARTBEAT_KEYS: [&str; 13] = [
    "installId",
    "authState",
    "planTier",
    "transactionType",
    "transactionsCount",
    "turnsCount",
    "activeDurationMs",
    "sessionsCount",
    "errorCount",
    "p95LatencyMs",
    "appVersion",
    "hostClient",
    "occurredAtMs",
];

const PLAN_TIERS: [&str; 4] = ["free", "pro", "team", "enterprise"];
const VALID_AUTH_STATES: [&str; 3] = ["anonymous", "byos_connected", "licensed"];
const VALID_TX_TYPES: [&str; 6] = [
    "chat_turn",
    "ui_generate",
    "patch_edit",
    "tournament",
    "export_artifact",
    "mcp_call",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityHeartbeatRequest {
    pub install_id: String,
    pub auth_state: String,
    pub plan_tier: String,
    pub transaction_type: String,
    pub transactions_count: i64,
    pub turns_count: i64,
    pub active_duration_ms: i64,
    pub sessions_count: i64,
    pub error_count: i64,
    pub p95_latency_ms: i64,
    pub app_version: String,
    pub host_client: String,
    pub occurred_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityHeartbeatAck {
    pub accepted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dropped_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExecutiveAnalyticsQuery {
    pub window: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AnalyticsWindow {
    H24,
    D7,
    D30,
    D90,
}

impl AnalyticsWindow {
    fn parse(raw: Option<&str>) -> Result<Self, String> {
        match raw.map(str::trim).filter(|s| !s.is_empty()) {
            None | Some("7d") => Ok(Self::D7),
            Some("24h") => Ok(Self::H24),
            Some("30d") => Ok(Self::D30),
            Some("90d") => Ok(Self::D90),
            Some(other) => Err(format!(
                "Unsupported window '{other}'; expected 24h | 7d | 30d | 90d"
            )),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::H24 => "24h",
            Self::D7 => "7d",
            Self::D30 => "30d",
            Self::D90 => "90d",
        }
    }

    fn granularity(self) -> &'static str {
        match self {
            Self::H24 => "hour",
            Self::D7 | Self::D30 | Self::D90 => "day",
        }
    }

    fn bucket_ms(self) -> i64 {
        match self {
            Self::H24 => MS_PER_HOUR,
            Self::D7 | Self::D30 | Self::D90 => MS_PER_DAY,
        }
    }

    fn bucket_count(self) -> usize {
        match self {
            Self::H24 => 24,
            Self::D7 => 7,
            Self::D30 => 30,
            Self::D90 => 90,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutiveTimeSeriesPointDto {
    pub bucket_start_ms: i64,
    pub bucket_label: String,
    pub active_users: usize,
    pub new_installs: usize,
    pub logged_in_users: usize,
    pub transactions: i64,
    pub ai_turns: i64,
    pub active_minutes: f64,
    pub error_rate_pct: f64,
    pub suppressed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TtftHistogramBucketDto {
    pub le_ms: i64,
    pub label: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TtftPercentilesDto {
    pub sample_count: usize,
    pub p50_ms: i64,
    pub p95_ms: i64,
    pub p99_ms: i64,
    pub buckets: Vec<TtftHistogramBucketDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuantizedTelemetryBands {
    pub token_bucket: String,
    pub latency_band: String,
    pub cache_hit_decile: String,
    pub error_band: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct H24DifferencingGuardResult {
    pub suppressed: bool,
    pub k_anonymity_violation_count: usize,
    pub adjusted_h24_total: usize,
    pub adjusted_cohorts: Vec<(String, usize)>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanBreakdownItemDto {
    pub plan_tier: String,
    pub users_count: usize,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutiveCohortBucketDto {
    pub label: String,
    pub installs_count: usize,
    pub transactions_count: i64,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserLifecycleDto {
    pub total_installed_devices: usize,
    pub new_installs_window: usize,
    pub logged_in_users: usize,
    pub licensed_users: usize,
    pub dau: usize,
    pub wau: usize,
    pub mau: usize,
    pub stickiness_pct: f64,
    pub retention_d1_pct: f64,
    pub retention_d7_pct: f64,
    pub retention_d30_pct: f64,
    pub plan_breakdown: Vec<PlanBreakdownItemDto>,
    pub suppressed: bool,
    pub k_anonymity_violation_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySummaryDto {
    pub total_transactions: i64,
    pub total_ai_turns: i64,
    pub transactions_per_active_user: f64,
    pub active_sessions: i64,
    pub median_active_minutes: f64,
    pub total_active_hours: f64,
    pub exports_count: i64,
    pub crash_free_session_pct: f64,
    pub error_rate_pct: f64,
    pub p95_latency_ms: i64,
    pub ttft_percentiles: TtftPercentilesDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuperAdminExecutiveAnalyticsDto {
    pub window: String,
    pub granularity: String,
    pub k_anonymity_min: usize,
    pub suppressed_below_k_count: usize,
    pub k_anonymity_violation_count: usize,
    pub user_lifecycle: UserLifecycleDto,
    pub activity_summary: ActivitySummaryDto,
    pub time_series: Vec<ExecutiveTimeSeriesPointDto>,
    pub transaction_breakdown: Vec<ExecutiveCohortBucketDto>,
    pub version_distribution: Vec<ExecutiveCohortBucketDto>,
}

#[derive(Debug, Clone)]
struct RollupRow {
    bucket_start_ms: i64,
    install_id: String,
    auth_state: String,
    plan_tier: String,
    transaction_type: String,
    transactions_count: i64,
    turns_count: i64,
    active_duration_ms: i64,
    sessions_count: i64,
    error_count: i64,
    p95_latency_ms: i64,
    app_version: String,
    host_client: String,
    created_at: i64,
}

fn round_1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round_2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn safe_pct(num: usize, den: usize) -> f64 {
    if den == 0 {
        return 0.0;
    }
    round_1(((num as f64 / den as f64) * 100.0).clamp(0.0, 100.0))
}

pub(crate) fn canonical_install_key(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("sha256:")
        && trimmed.len() == 39
        && trimmed[7..]
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return trimmed.to_string();
    }
    let mut hasher = Sha256::new();
    hasher.update(trimmed.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        let _ = write!(hex, "{b:02x}");
    }
    format!("sha256:{}", &hex[..32])
}

fn validate_raw_heartbeat_object(val: &Value) -> Result<(), (String, Option<String>)> {
    let Some(obj) = val.as_object() else {
        return Err((
            "Heartbeat payload must be a JSON object".to_string(),
            Some("body".to_string()),
        ));
    };
    for key in obj.keys() {
        if !ALLOWED_HEARTBEAT_KEYS.contains(&key.as_str()) {
            return Err((
                format!("Zero-PII policy forbids unallowlisted field '{key}'"),
                Some(key.clone()),
            ));
        }
    }
    let (_, server_redactions) = scrub_json_server_pii(val);
    let edge_scrub = scrub_zero_pii(&val.to_string());
    if server_redactions > 0 || edge_scrub.redaction_count > 0 {
        return Err((
            "Zero-PII policy rejected embedded PII, secret, or filesystem path pattern".to_string(),
            None,
        ));
    }
    Ok(())
}

fn validate_heartbeat_fields(req: &ActivityHeartbeatRequest) -> Result<(), (String, &'static str)> {
    let id = req.install_id.trim();
    if !(8..=96).contains(&id.len())
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ':' | '.'))
    {
        return Err((
            "installId must be 8..=96 safe ASCII characters".to_string(),
            "installId",
        ));
    }
    if !VALID_AUTH_STATES.contains(&req.auth_state.trim()) {
        return Err((
            "authState must be anonymous | byos_connected | licensed".to_string(),
            "authState",
        ));
    }
    if !PLAN_TIERS.contains(&req.plan_tier.trim()) {
        return Err((
            "planTier must be free | pro | team | enterprise".to_string(),
            "planTier",
        ));
    }
    if !VALID_TX_TYPES.contains(&req.transaction_type.trim()) {
        return Err(("Invalid transactionType".to_string(), "transactionType"));
    }
    validate_heartbeat_bounds(req)
}

fn is_safe_ascii_token(s: &str) -> bool {
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'+'))
}

fn validate_heartbeat_bounds(req: &ActivityHeartbeatRequest) -> Result<(), (String, &'static str)> {
    if !(0..=10_000).contains(&req.transactions_count) {
        return Err((
            "transactionsCount out of bounds (0..=10000)".to_string(),
            "transactionsCount",
        ));
    }
    if !(0..=10_000).contains(&req.turns_count) {
        return Err((
            "turnsCount out of bounds (0..=10000)".to_string(),
            "turnsCount",
        ));
    }
    if !(0..=86_400_000).contains(&req.active_duration_ms) {
        return Err((
            "activeDurationMs out of bounds".to_string(),
            "activeDurationMs",
        ));
    }
    if !(0..=1_000).contains(&req.sessions_count) || !(0..=10_000).contains(&req.error_count) {
        return Err((
            "sessionsCount or errorCount out of bounds".to_string(),
            "sessionsCount",
        ));
    }
    if !(0..=600_000).contains(&req.p95_latency_ms) {
        return Err(("p95LatencyMs out of bounds".to_string(), "p95LatencyMs"));
    }
    let ver = req.app_version.trim();
    if ver.is_empty() || ver.len() > 32 || !is_safe_ascii_token(ver) {
        return Err((
            "appVersion must be 1..=32 safe ASCII characters (alphanumeric, ., -, _, +)"
                .to_string(),
            "appVersion",
        ));
    }
    let host = req.host_client.trim();
    if host.is_empty() || host.len() > 48 || !is_safe_ascii_token(host) {
        return Err((
            "hostClient must be 1..=48 safe ASCII characters (alphanumeric, ., -, _, +)"
                .to_string(),
            "hostClient",
        ));
    }
    Ok(())
}

fn check_heartbeat_opt_in(
    pool: &SqlitePool,
    env_override: &TelemetryEnvOverride,
) -> Result<Option<&'static str>, String> {
    if env_override.airgapped {
        return Ok(Some("airgapped"));
    }
    if env_override.telemetry_disabled_by_env {
        return Ok(Some("telemetry_disabled"));
    }
    let prefs = get_telemetry_preferences_with_env(pool, env_override)
        .map_err(|e| format!("telemetry preference lookup failed: {e:?}"))?;
    if !prefs.telemetry_enabled {
        return Ok(Some("telemetry_disabled"));
    }
    Ok(None)
}

fn persist_activity_heartbeat(
    pool: &SqlitePool,
    req: &ActivityHeartbeatRequest,
) -> Result<(), String> {
    let now_ms = Utc::now().timestamp_millis();
    let min_ms = now_ms - 90 * MS_PER_DAY;
    let max_ms = now_ms + MAX_FUTURE_SKEW_MS;
    let occurred_ms = req
        .occurred_at_ms
        .filter(|ts| *ts > 0)
        .map(|ts| ts.clamp(min_ms, max_ms))
        .unwrap_or(now_ms);
    let bucket_start_ms = (occurred_ms / MS_PER_HOUR) * MS_PER_HOUR;
    let hashed_install = canonical_install_key(&req.install_id);
    let row_id = format!("roll_{}", Uuid::new_v4().simple());
    let actor =
        shared_write_actor_for_pool(pool).map_err(|e| format!("write actor init failed: {e}"))?;
    let auth_state = req.auth_state.trim().to_string();
    let plan_tier = req.plan_tier.trim().to_string();
    let tx_type = req.transaction_type.trim().to_string();
    let app_version = req.app_version.trim().to_string();
    let host_client = req.host_client.trim().to_string();
    let (tx_cnt, turns_cnt, dur_ms, sess_cnt, err_cnt, p95_ms) = (
        req.transactions_count,
        req.turns_count,
        req.active_duration_ms,
        req.sessions_count,
        req.error_count,
        req.p95_latency_ms,
    );

    actor
        .execute_immediate(move |tx| {
            tx.execute(
                "INSERT INTO cloud_activity_rollups (
                    id, bucket_start_ms, granularity, install_id, auth_state, plan_tier,
                    transaction_type, transactions_count, turns_count, active_duration_ms,
                    sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at
                ) VALUES (?1, ?2, 'hour', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    row_id, bucket_start_ms, hashed_install, auth_state, plan_tier, tx_type,
                    tx_cnt, turns_cnt, dur_ms, sess_cnt, err_cnt, p95_ms, app_version,
                    host_client, now_ms
                ],
            )?;
            Ok(())
        })
        .map_err(|e| format!("persist activity rollup failed: {e}"))
}

fn normalize_license_plan_tier(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "enterprise" => "enterprise",
        "team" => "team",
        "pro" => "pro",
        _ => "free",
    }
}

fn derive_local_auth_and_plan(
    conn: &rusqlite::Connection,
    tenant_id: Option<&str>,
    now_ms: i64,
) -> (&'static str, &'static str) {
    let scoped_tenant = tenant_id.map(str::trim).filter(|s| !s.is_empty());
    let active_license_tier: Option<String> = match scoped_tenant {
        Some(tid) => conn
            .query_row(
                "SELECT LOWER(tier) FROM cloud_offline_licenses
                 WHERE revoked = 0 AND expires_at > ?1 AND cowok_org_id = ?2
                 ORDER BY CASE LOWER(tier)
                     WHEN 'enterprise' THEN 4
                     WHEN 'team' THEN 3
                     WHEN 'pro' THEN 2
                     ELSE 1
                 END DESC, issued_at DESC
                 LIMIT 1",
                params![now_ms, tid],
                |r| r.get(0),
            )
            .ok(),
        None => conn
            .query_row(
                "SELECT LOWER(tier) FROM cloud_offline_licenses
                 WHERE revoked = 0 AND expires_at > ?1
                 ORDER BY CASE LOWER(tier)
                     WHEN 'enterprise' THEN 4
                     WHEN 'team' THEN 3
                     WHEN 'pro' THEN 2
                     ELSE 1
                 END DESC, issued_at DESC
                 LIMIT 1",
                params![now_ms],
                |r| r.get(0),
            )
            .ok(),
    };
    if let Some(tier) = active_license_tier {
        return ("licensed", normalize_license_plan_tier(&tier));
    }

    let has_active_byos = match scoped_tenant {
        Some(tid) => conn
            .query_row(
                "SELECT 1 FROM byos_accounts WHERE tenant_id = ?1 AND is_active = 1 LIMIT 1",
                params![tid],
                |r| r.get::<_, i64>(0),
            )
            .is_ok(),
        None => conn
            .query_row(
                "SELECT 1 FROM byos_accounts WHERE is_active = 1 LIMIT 1",
                [],
                |r| r.get::<_, i64>(0),
            )
            .is_ok(),
    };
    if has_active_byos {
        return ("byos_connected", "free");
    }

    ("anonymous", "free")
}

fn sanitize_host_client(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || scrub_zero_pii(trimmed).redaction_count > 0 {
        return DEFAULT_HOST_CLIENT.to_string();
    }
    let token = trimmed
        .split(|c: char| c.is_ascii_whitespace() || c == '/')
        .next()
        .unwrap_or_default();
    let cleaned: String = token
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'))
        .take(MAX_HOST_CLIENT_LEN)
        .collect();
    cleaned
}

#[allow(clippy::too_many_arguments)]
fn record_activity_rollup_sync(
    pool: &SqlitePool,
    env_override: &TelemetryEnvOverride,
    tenant_id: Option<&str>,
    transaction_type: &'static str,
    turns_count: i64,
    latency_ms: i64,
    had_error: bool,
    host_client: String,
) {
    if env_override.airgapped || env_override.telemetry_disabled_by_env {
        return;
    }
    let prefs_res = match tenant_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(tid) => get_telemetry_preferences_for_tenant_with_env(pool, tid, env_override),
        None => get_telemetry_preferences_with_env(pool, env_override),
    };
    let Ok(prefs) = prefs_res else {
        return;
    };
    if !prefs.telemetry_enabled || !prefs.effective_enabled {
        return;
    }
    let Ok(conn) = pool.connection() else {
        return;
    };
    let now_ms = Utc::now().timestamp_millis();
    let (auth_state, plan_tier) = derive_local_auth_and_plan(&conn, tenant_id, now_ms);
    drop(conn);

    let req = ActivityHeartbeatRequest {
        install_id: canonical_install_key(&prefs.install_id),
        auth_state: auth_state.to_string(),
        plan_tier: plan_tier.to_string(),
        transaction_type: transaction_type.to_string(),
        transactions_count: SINGLE_TRANSACTION_COUNT,
        turns_count: turns_count.clamp(0, MAX_ROLLUP_TURNS),
        active_duration_ms: ZERO_ACTIVE_DURATION_MS,
        sessions_count: ZERO_SESSIONS_COUNT,
        error_count: i64::from(had_error),
        p95_latency_ms: latency_ms.clamp(0, MAX_ROLLUP_LATENCY_MS),
        app_version: DAEMON_APP_VERSION.to_string(),
        host_client,
        occurred_at_ms: Some(now_ms),
    };
    let _ = persist_activity_heartbeat(pool, &req);
}

pub(crate) fn record_activity_rollup_nonblocking(
    pool: &SqlitePool,
    transaction_type: &'static str,
    turns_count: i64,
    latency_ms: i64,
    had_error: bool,
    host_client: &str,
) {
    spawn_activity_rollup_nonblocking(
        pool,
        None,
        transaction_type,
        turns_count,
        latency_ms,
        had_error,
        host_client,
    );
}

fn spawn_activity_rollup_nonblocking(
    pool: &SqlitePool,
    tenant_id: Option<String>,
    transaction_type: &'static str,
    turns_count: i64,
    latency_ms: i64,
    had_error: bool,
    host_client: &str,
) {
    if !VALID_TX_TYPES.contains(&transaction_type) {
        return;
    }
    let env_override = TelemetryEnvOverride::from_process_env();
    if env_override.airgapped || env_override.telemetry_disabled_by_env {
        return;
    }
    let Ok(handle) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let pool_cloned = pool.clone();
    let safe_host = sanitize_host_client(host_client);
    handle.spawn(async move {
        let _ = tokio::task::spawn_blocking(move || {
            record_activity_rollup_sync(
                &pool_cloned,
                &env_override,
                tenant_id.as_deref(),
                transaction_type,
                turns_count,
                latency_ms,
                had_error,
                safe_host,
            );
        })
        .await;
    });
}

fn parse_and_validate_heartbeat(
    body: &[u8],
    request_id: &str,
) -> Result<ActivityHeartbeatRequest, Response> {
    if body.len() > MAX_HEARTBEAT_BODY_BYTES {
        return Err(json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Activity heartbeat payload exceeds 64 KiB",
            Some("body"),
            request_id.to_string(),
        ));
    }
    let raw_val: Value = serde_json::from_slice(body).map_err(|e| {
        json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("Invalid heartbeat JSON: {e}"),
            Some("body"),
            request_id.to_string(),
        )
    })?;
    if let Err((msg, field)) = validate_raw_heartbeat_object(&raw_val) {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            msg,
            field.as_deref(),
            request_id.to_string(),
        ));
    }
    let parsed: ActivityHeartbeatRequest = serde_json::from_value(raw_val).map_err(|e| {
        json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("Heartbeat schema validation failed: {e}"),
            Some("body"),
            request_id.to_string(),
        )
    })?;
    if let Err((msg, field)) = validate_heartbeat_fields(&parsed) {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            msg,
            Some(field),
            request_id.to_string(),
        ));
    }
    Ok(parsed)
}

/// `POST /api/v1/telemetry/activity-heartbeat` (alias `/v1/telemetry/activity-heartbeat`)
pub async fn handle_activity_heartbeat(
    State(state): State<DaemonAppState>,
    Extension(limiter): Extension<Arc<IngestRateLimiter>>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let parsed = match parse_and_validate_heartbeat(&body, &request_id) {
        Ok(req) => req,
        Err(resp) => return resp,
    };

    let client_ip = extract_client_ip(&state, &Method::POST, &uri, &headers, &body);
    if let Err(exceeded) = limiter.check_and_record(&parsed.install_id, &client_ip) {
        return rate_limited_response(exceeded.retry_after_secs, request_id);
    }

    let env_override = TelemetryEnvOverride::from_process_env();
    let pool = state.registry.pool().clone();
    let opt_out_pool = pool.clone();
    let opt_check =
        tokio::task::spawn_blocking(move || check_heartbeat_opt_in(&opt_out_pool, &env_override))
            .await;
    match opt_check {
        Ok(Ok(Some(dropped_reason))) => {
            return json_ok(
                StatusCode::OK,
                ActivityHeartbeatAck {
                    accepted: false,
                    reason: None,
                    dropped_reason: Some(dropped_reason.to_string()),
                },
                request_id,
            );
        }
        Ok(Ok(None)) => {}
        Ok(Err(msg)) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                msg,
                None,
                request_id,
            );
        }
        Err(_) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Heartbeat opt-in worker panicked",
                None,
                request_id,
            );
        }
    }

    match tokio::task::spawn_blocking(move || persist_activity_heartbeat(&pool, &parsed)).await {
        Ok(Ok(())) => json_ok(
            StatusCode::OK,
            ActivityHeartbeatAck {
                accepted: true,
                reason: Some("recorded".to_string()),
                dropped_reason: None,
            },
            request_id,
        ),
        Ok(Err(msg)) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            msg,
            None,
            request_id,
        ),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Heartbeat persist worker panicked",
            None,
            request_id,
        ),
    }
}

fn load_rollup_rows(
    conn: &rusqlite::Connection,
    since_ms: i64,
    until_ms: i64,
) -> Result<Vec<RollupRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT bucket_start_ms, install_id, auth_state, plan_tier, transaction_type,
                    transactions_count, turns_count, active_duration_ms, sessions_count,
                    error_count, p95_latency_ms, app_version, host_client, created_at
             FROM cloud_activity_rollups
             WHERE bucket_start_ms >= ?1 AND bucket_start_ms <= ?2",
        )
        .map_err(|e| format!("prepare rollup query: {e}"))?;
    let rows = stmt
        .query_map(params![since_ms, until_ms], |r| {
            Ok(RollupRow {
                bucket_start_ms: r.get(0)?,
                install_id: canonical_install_key(&r.get::<_, String>(1)?),
                auth_state: r.get(2)?,
                plan_tier: r.get(3)?,
                transaction_type: r.get(4)?,
                transactions_count: r.get(5)?,
                turns_count: r.get(6)?,
                active_duration_ms: r.get(7)?,
                sessions_count: r.get(8)?,
                error_count: r.get(9)?,
                p95_latency_ms: r.get(10)?,
                app_version: r.get(11)?,
                host_client: r.get(12)?,
                created_at: r.get(13)?,
            })
        })
        .map_err(|e| format!("query rollups: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("decode rollup row: {e}"))
}

fn load_telemetry_events_min(
    conn: &rusqlite::Connection,
    since_ms: i64,
    until_ms: i64,
) -> Result<Vec<(String, i64, bool)>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT install_id, occurred_at, LOWER(event_name) = 'app_crash'
             FROM cloud_telemetry_events
             WHERE occurred_at >= ?1 AND occurred_at <= ?2",
        )
        .map_err(|e| format!("prepare telemetry events: {e}"))?;
    let rows = stmt
        .query_map(params![since_ms, until_ms], |r| {
            Ok((
                canonical_install_key(&r.get::<_, String>(0)?),
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)? != 0,
            ))
        })
        .map_err(|e| format!("query telemetry events: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("decode telemetry event: {e}"))
}

fn observe_install_first_seen_sql(
    conn: &rusqlite::Connection,
    sql: &str,
    first_seen_ms: &mut HashMap<String, i64>,
) -> Result<(), String> {
    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| format!("prepare first_seen: {e}"))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
        .map_err(|e| format!("query first_seen: {e}"))?;
    for item in rows {
        let (raw_id, min_ts) = item.map_err(|e| format!("decode first_seen: {e}"))?;
        let key = canonical_install_key(&raw_id);
        first_seen_ms
            .entry(key)
            .and_modify(|prev| *prev = (*prev).min(min_ts))
            .or_insert(min_ts);
    }
    Ok(())
}

fn load_all_install_first_seen(
    conn: &rusqlite::Connection,
) -> Result<HashMap<String, i64>, String> {
    let mut first_seen_ms = HashMap::new();
    observe_install_first_seen_sql(
        conn,
        "SELECT install_id, MIN(bucket_start_ms) FROM cloud_activity_rollups GROUP BY install_id",
        &mut first_seen_ms,
    )?;
    observe_install_first_seen_sql(
        conn,
        "SELECT install_id, MIN(occurred_at) FROM cloud_telemetry_events GROUP BY install_id",
        &mut first_seen_ms,
    )?;
    Ok(first_seen_ms)
}

fn load_total_installed_devices_fast(
    conn: &rusqlite::Connection,
    first_seen_count: usize,
) -> usize {
    // Canonicalize distinct keys from rollups as well so legacy/raw and canonicalized
    // rows for the same install never double-count above `load_all_install_first_seen`.
    let mut canonical_rollups = HashSet::new();
    if let Ok(mut stmt) = conn.prepare("SELECT DISTINCT install_id FROM cloud_activity_rollups") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for raw_id in rows.flatten() {
                canonical_rollups.insert(canonical_install_key(&raw_id));
            }
        }
    }
    first_seen_count.max(canonical_rollups.len())
}

fn load_crash_occurrences_since(conn: &rusqlite::Connection, since_ms: i64) -> Result<i64, String> {
    let count: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(occurrence_count), 0) FROM cloud_crash_groups WHERE last_seen_at >= ?1",
            params![since_ms],
            |r| r.get(0),
        )
        .unwrap_or(0);
    Ok(count.max(0))
}

fn load_active_offline_license_tiers(
    conn: &rusqlite::Connection,
    now_ms: i64,
) -> HashMap<String, usize> {
    let mut out = HashMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT LOWER(tier), COUNT(1) FROM cloud_offline_licenses
         WHERE revoked = 0 AND expires_at > ?1
         GROUP BY LOWER(tier)",
    ) else {
        return out;
    };
    if let Ok(rows) = stmt.query_map(params![now_ms], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    }) {
        for (tier, cnt) in rows.flatten() {
            out.insert(tier, cnt.max(0) as usize);
        }
    }
    out
}

struct LifecycleCollector {
    first_seen_ms: HashMap<String, i64>,
    active_days: HashMap<String, HashSet<i64>>,
    latest_identity: HashMap<String, (i64, i64, String, String)>,
    dau_set: HashSet<String>,
    wau_set: HashSet<String>,
    mau_set: HashSet<String>,
}

impl LifecycleCollector {
    fn new() -> Self {
        Self {
            first_seen_ms: HashMap::new(),
            active_days: HashMap::new(),
            latest_identity: HashMap::new(),
            dau_set: HashSet::new(),
            wau_set: HashSet::new(),
            mau_set: HashSet::new(),
        }
    }

    fn observe_activity(&mut self, install_id: &str, ts_ms: i64, now_ms: i64) {
        self.first_seen_ms
            .entry(install_id.to_string())
            .and_modify(|prev| *prev = (*prev).min(ts_ms))
            .or_insert(ts_ms);
        self.active_days
            .entry(install_id.to_string())
            .or_default()
            .insert(ts_ms.div_euclid(MS_PER_DAY));
        if ts_ms >= now_ms - MS_PER_DAY && ts_ms <= now_ms {
            self.dau_set.insert(install_id.to_string());
        }
        if ts_ms >= now_ms - 7 * MS_PER_DAY && ts_ms <= now_ms {
            self.wau_set.insert(install_id.to_string());
        }
        if ts_ms >= now_ms - 30 * MS_PER_DAY && ts_ms <= now_ms {
            self.mau_set.insert(install_id.to_string());
        }
    }

    fn observe_identity(&mut self, row: &RollupRow) {
        let candidate = (
            row.bucket_start_ms,
            row.created_at,
            row.auth_state.clone(),
            row.plan_tier.clone(),
        );
        self.latest_identity
            .entry(row.install_id.clone())
            .and_modify(|curr| {
                if (candidate.0, candidate.1) >= (curr.0, curr.1) {
                    *curr = candidate.clone();
                }
            })
            .or_insert(candidate);
    }
}

fn compute_retention_with_cohort(
    collector: &LifecycleCollector,
    lag_days: i64,
    retention_since_ms: i64,
    now_ms: i64,
) -> (f64, usize) {
    let today_day = now_ms.div_euclid(MS_PER_DAY);
    let min_cohort_day = retention_since_ms.div_euclid(MS_PER_DAY);
    let mut eligible = 0usize;
    let mut retained = 0usize;
    for (install_id, first_ms) in &collector.first_seen_ms {
        let first_day = first_ms.div_euclid(MS_PER_DAY);
        if first_day >= min_cohort_day && today_day - first_day >= lag_days {
            eligible += 1;
            if collector
                .active_days
                .get(install_id)
                .is_some_and(|days| days.contains(&(first_day + lag_days)))
            {
                retained += 1;
            }
        }
    }
    (safe_pct(retained, eligible), eligible)
}

fn build_user_lifecycle(
    collector: &LifecycleCollector,
    offline_licenses: &HashMap<String, usize>,
    total_installed_devices: usize,
    retention_since_ms: i64,
    window_start_ms: i64,
    now_ms: i64,
) -> UserLifecycleDto {
    let new_installs_window = collector
        .first_seen_ms
        .values()
        .filter(|&&ts| ts >= window_start_ms && ts <= now_ms)
        .count();
    let mut logged_in_users = 0usize;
    let mut rollup_licensed_users = 0usize;
    let mut plan_counts: HashMap<String, usize> = HashMap::new();
    for (_, _, auth_state, plan_tier) in collector.latest_identity.values() {
        if auth_state == "byos_connected" || auth_state == "licensed" {
            logged_in_users += 1;
        }
        if auth_state == "licensed" || plan_tier != "free" {
            rollup_licensed_users += 1;
        }
        *plan_counts.entry(plan_tier.clone()).or_insert(0) += 1;
    }
    let active_offline_total: usize = offline_licenses.values().sum();
    let licensed_users = rollup_licensed_users.max(active_offline_total);
    let mut plan_total: usize = plan_counts.values().sum();
    if plan_total == 0 && active_offline_total > 0 {
        for (tier, cnt) in offline_licenses {
            *plan_counts.entry(tier.clone()).or_insert(0) += *cnt;
        }
        plan_total = active_offline_total;
    }
    let disclosed_plan_total: usize = PLAN_TIERS
        .iter()
        .map(|tier| {
            let cnt = *plan_counts.get(*tier).unwrap_or(&0);
            if cnt >= K_ANONYMITY_MIN {
                cnt
            } else {
                0
            }
        })
        .sum();
    let any_plan_suppressed = PLAN_TIERS.iter().any(|tier| {
        let cnt = *plan_counts.get(*tier).unwrap_or(&0);
        cnt > 0 && cnt < K_ANONYMITY_MIN
    });
    let plan_residual = plan_total.saturating_sub(disclosed_plan_total);
    let plan_residual_below_k = plan_residual > 0 && plan_residual < K_ANONYMITY_MIN;
    let lifecycle_suppressed = any_plan_suppressed || plan_residual_below_k;
    let plan_breakdown: Vec<PlanBreakdownItemDto> = PLAN_TIERS
        .iter()
        .filter_map(|tier| {
            let cnt = *plan_counts.get(*tier).unwrap_or(&0);
            if cnt > 0 && cnt < K_ANONYMITY_MIN {
                // Suppress small plan cohorts (1..K_ANONYMITY_MIN) to enforce k-anonymity >= 5.
                return None;
            }
            if lifecycle_suppressed && cnt == 0 {
                // Avoid disclosing zero-count plan tiers when another tier was suppressed,
                // preventing single-tier residual attribution.
                return None;
            }
            Some(PlanBreakdownItemDto {
                plan_tier: (*tier).to_string(),
                users_count: cnt,
                share_pct: safe_pct(cnt, disclosed_plan_total),
            })
        })
        .collect();
    let k_anonymity_violation_count = plan_breakdown
        .iter()
        .filter(|b| b.users_count > 0 && b.users_count < K_ANONYMITY_MIN)
        .count();
    let dau = collector.dau_set.len();
    let wau = collector.wau_set.len();
    let mau = collector.mau_set.len();
    let (raw_d1_pct, d1_eligible) =
        compute_retention_with_cohort(collector, 1, retention_since_ms, now_ms);
    let (raw_d7_pct, d7_eligible) =
        compute_retention_with_cohort(collector, 7, retention_since_ms, now_ms);
    let (raw_d30_pct, d30_eligible) =
        compute_retention_with_cohort(collector, 30, retention_since_ms, now_ms);
    let mut retention_suppressed = false;
    let retention_d1_pct = if d1_eligible > 0 && d1_eligible < K_ANONYMITY_MIN {
        retention_suppressed = true;
        0.0
    } else {
        raw_d1_pct
    };
    let retention_d7_pct = if d7_eligible > 0 && d7_eligible < K_ANONYMITY_MIN {
        retention_suppressed = true;
        0.0
    } else {
        raw_d7_pct
    };
    let retention_d30_pct = if d30_eligible > 0 && d30_eligible < K_ANONYMITY_MIN {
        retention_suppressed = true;
        0.0
    } else {
        raw_d30_pct
    };
    UserLifecycleDto {
        total_installed_devices,
        new_installs_window,
        logged_in_users,
        licensed_users,
        dau,
        wau,
        mau,
        stickiness_pct: safe_pct(dau, mau),
        retention_d1_pct,
        retention_d7_pct,
        retention_d30_pct,
        plan_breakdown,
        suppressed: lifecycle_suppressed || retention_suppressed,
        k_anonymity_violation_count,
    }
}

/// Hardens a `UserLifecycleDto` strictly against `k < 5` exposure and residual differencing
/// across scalar lifecycle fields, derived ratios (`stickiness_pct`, `retention_d*_pct`),
/// and plan cohorts.
pub fn suppress_user_lifecycle_below_k(lifecycle: &mut UserLifecycleDto) -> usize {
    let mut suppressed = lifecycle.suppressed;
    let dau_below_k = lifecycle.dau > 0 && lifecycle.dau < K_ANONYMITY_MIN;
    let mau_below_k = lifecycle.mau > 0 && lifecycle.mau < K_ANONYMITY_MIN;
    let total_below_k = lifecycle.total_installed_devices > 0
        && lifecycle.total_installed_devices < K_ANONYMITY_MIN;

    for field in [
        &mut lifecycle.total_installed_devices,
        &mut lifecycle.new_installs_window,
        &mut lifecycle.logged_in_users,
        &mut lifecycle.licensed_users,
        &mut lifecycle.dau,
        &mut lifecycle.wau,
        &mut lifecycle.mau,
    ] {
        if *field > 0 && *field < K_ANONYMITY_MIN {
            *field = 0;
            suppressed = true;
        }
    }

    if dau_below_k || mau_below_k || lifecycle.dau == 0 || lifecycle.mau == 0 {
        if lifecycle.stickiness_pct != 0.0 || dau_below_k || mau_below_k {
            lifecycle.stickiness_pct = 0.0;
            if dau_below_k || mau_below_k {
                suppressed = true;
            }
        }
    }

    if total_below_k || lifecycle.total_installed_devices == 0 {
        if lifecycle.retention_d1_pct != 0.0
            || lifecycle.retention_d7_pct != 0.0
            || lifecycle.retention_d30_pct != 0.0
        {
            lifecycle.retention_d1_pct = 0.0;
            lifecycle.retention_d7_pct = 0.0;
            lifecycle.retention_d30_pct = 0.0;
            if total_below_k {
                suppressed = true;
            }
        }
    }

    let before_len = lifecycle.plan_breakdown.len();
    lifecycle
        .plan_breakdown
        .retain(|b| b.users_count >= K_ANONYMITY_MIN);
    if lifecycle.plan_breakdown.len() < before_len {
        suppressed = true;
    }
    let plan_sum: usize = lifecycle.plan_breakdown.iter().map(|b| b.users_count).sum();
    let residual = lifecycle.total_installed_devices.abs_diff(plan_sum);
    if plan_sum > 0 && residual > 0 && residual < K_ANONYMITY_MIN {
        lifecycle.plan_breakdown.clear();
        suppressed = true;
    }
    lifecycle.suppressed = suppressed;
    let scalar_violations = [
        lifecycle.total_installed_devices,
        lifecycle.new_installs_window,
        lifecycle.logged_in_users,
        lifecycle.licensed_users,
        lifecycle.dau,
        lifecycle.wau,
        lifecycle.mau,
    ]
    .into_iter()
    .filter(|&v| v > 0 && v < K_ANONYMITY_MIN)
    .count();
    let plan_violations = lifecycle
        .plan_breakdown
        .iter()
        .filter(|b| b.users_count > 0 && b.users_count < K_ANONYMITY_MIN)
        .count();
    lifecycle.k_anonymity_violation_count = scalar_violations + plan_violations;
    lifecycle.k_anonymity_violation_count
}

/// Guards H24 rolling-window totals against overlapping-cohort differencing attacks where
/// `abs(h24_total - overlapping_cohort_sum)` leaves a residual `< K_ANONYMITY_MIN` (5).
pub fn guard_h24_rolling_window_differencing(
    h24_total: usize,
    overlapping_cohorts: &[(&str, usize)],
) -> H24DifferencingGuardResult {
    let mut suppressed = false;
    let mut adjusted_cohorts: Vec<(String, usize)> = overlapping_cohorts
        .iter()
        .map(|(label, cnt)| {
            if *cnt > 0 && *cnt < K_ANONYMITY_MIN {
                suppressed = true;
                ((*label).to_string(), 0)
            } else {
                ((*label).to_string(), *cnt)
            }
        })
        .collect();

    let mut adjusted_h24_total = if h24_total > 0 && h24_total < K_ANONYMITY_MIN {
        suppressed = true;
        0
    } else {
        h24_total
    };

    let cohort_sum: usize = adjusted_cohorts.iter().map(|(_, c)| *c).sum();
    let residual = adjusted_h24_total.abs_diff(cohort_sum);
    let mut reason = if suppressed {
        Some("cohort_below_k_anonymity".to_string())
    } else {
        None
    };

    if residual > 0 && residual < K_ANONYMITY_MIN && (adjusted_h24_total > 0 || cohort_sum > 0) {
        suppressed = true;
        adjusted_h24_total = 0;
        for (_, cnt) in &mut adjusted_cohorts {
            *cnt = 0;
        }
        reason = Some("h24_rolling_window_differencing_residual_below_k".to_string());
    }

    let k_anonymity_violation_count =
        usize::from(adjusted_h24_total > 0 && adjusted_h24_total < K_ANONYMITY_MIN)
            + adjusted_cohorts
                .iter()
                .filter(|(_, c)| *c > 0 && *c < K_ANONYMITY_MIN)
                .count();

    H24DifferencingGuardResult {
        suppressed,
        k_anonymity_violation_count,
        adjusted_h24_total,
        adjusted_cohorts,
        reason,
    }
}

/// Quantizes raw telemetry counters into coarse Zero-PII enum bands for `TelemetryOutbox`.
pub fn quantize_telemetry_band(
    tokens_total: i64,
    latency_ms: i64,
    cache_hit_ratio: Option<f64>,
    error_count: i64,
) -> QuantizedTelemetryBands {
    let token_bucket = match tokens_total {
        t if t <= 0 => "0",
        1..=1_000 => "1_1k",
        1_001..=8_000 => "1k_8k",
        8_001..=32_000 => "8k_32k",
        32_001..=128_000 => "32k_128k",
        _ => "128k_plus",
    };
    let latency_band = match latency_ms {
        l if l < 100 => "lt_100ms",
        100..=500 => "100_500ms",
        501..=2_000 => "500_2000ms",
        2_001..=10_000 => "2000_10000ms",
        _ => "gt_10000ms",
    };
    let cache_hit_decile = match cache_hit_ratio {
        Some(r) if r.is_finite() => {
            let clamped = r.clamp(0.0, 1.0);
            let decile = ((clamped * 10.0).floor() as usize).min(9);
            match decile {
                0 => "d0_0_9",
                1 => "d1_10_19",
                2 => "d2_20_29",
                3 => "d3_30_39",
                4 => "d4_40_49",
                5 => "d5_50_59",
                6 => "d6_60_69",
                7 => "d7_70_79",
                8 => "d8_80_89",
                _ => "d9_90_100",
            }
        }
        _ => "unmeasured",
    };
    let error_band = match error_count {
        e if e <= 0 => "none",
        1 => "single",
        2..=5 => "low_2_5",
        _ => "high_gt5",
    };
    QuantizedTelemetryBands {
        token_bucket: token_bucket.to_string(),
        latency_band: latency_band.to_string(),
        cache_hit_decile: cache_hit_decile.to_string(),
        error_band: error_band.to_string(),
    }
}

/// Sanitizes an arbitrary telemetry payload into strictly quantized enum bands, stripping
/// all raw prompts, workspace paths, session IDs, and project identifiers.
pub fn sanitize_telemetry_outbox_payload(event_name: &str, raw_payload: &Value) -> Value {
    let tokens_in = raw_payload
        .get("tokensIn")
        .or_else(|| raw_payload.get("tokenIn"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let tokens_out = raw_payload
        .get("tokensOut")
        .or_else(|| raw_payload.get("tokenOut"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let total_tokens = raw_payload
        .get("totalTokens")
        .and_then(Value::as_i64)
        .unwrap_or_else(|| tokens_in.saturating_add(tokens_out));
    let latency_ms = raw_payload
        .get("latencyMs")
        .or_else(|| raw_payload.get("ttftMs"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let cache_hit_ratio = raw_payload.get("cacheHitRatio").and_then(Value::as_f64);
    let error_count = raw_payload
        .get("errorCount")
        .and_then(Value::as_i64)
        .unwrap_or(0);

    let bands = quantize_telemetry_band(total_tokens, latency_ms, cache_hit_ratio, error_count);
    let safe_event: String = event_name
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .take(64)
        .collect();
    serde_json::json!({
        "schemaVersion": 2,
        "eventName": if safe_event.is_empty() { "harness_event".to_string() } else { safe_event },
        "tokenBucket": bands.token_bucket,
        "latencyBand": bands.latency_band,
        "cacheHitDecile": bands.cache_hit_decile,
        "errorBand": bands.error_band,
    })
}

/// Emits a strictly quantized telemetry event into `telemetry_outbox` under `cloud-control-plane`.
pub fn emit_quantized_telemetry_outbox_event(
    pool: &SqlitePool,
    tenant_id: &str,
    event_name: &str,
    tokens_total: i64,
    latency_ms: i64,
    cache_hit_ratio: Option<f64>,
    error_count: i64,
) -> Result<EnqueueTelemetryResult, String> {
    let bands = quantize_telemetry_band(tokens_total, latency_ms, cache_hit_ratio, error_count);
    let payload = serde_json::json!({
        "schemaVersion": 2,
        "tokenBucket": bands.token_bucket,
        "latencyBand": bands.latency_band,
        "cacheHitDecile": bands.cache_hit_decile,
        "errorBand": bands.error_band,
    });
    enqueue_telemetry_event_for_tenant(
        pool,
        tenant_id,
        &EnqueueTelemetryInput {
            channel: "cowok_ai".to_string(),
            event_group: "feature_usage".to_string(),
            event_name: event_name.to_string(),
            payload,
        },
    )
    .map_err(|e| format!("quantized telemetry outbox enqueue failed: {e:?}"))
}

fn weighted_duration_at(sorted_pairs: &[(i64, i64)], target_idx: i128) -> i64 {
    let mut cumulative: i128 = 0;
    for &(duration_ms, weight) in sorted_pairs {
        cumulative += weight as i128;
        if cumulative > target_idx {
            return duration_ms;
        }
    }
    sorted_pairs.last().map(|(d, _)| *d).unwrap_or(0)
}

fn compute_median_minutes(weighted_durations_ms: &[(i64, i64)]) -> f64 {
    let mut sorted: Vec<(i64, i64)> = weighted_durations_ms
        .iter()
        .copied()
        .filter(|(d, w)| *d > 0 && *w > 0)
        .collect();
    if sorted.is_empty() {
        return 0.0;
    }
    sorted.sort_unstable_by_key(|(d, _)| *d);
    let total_weight: i128 = sorted.iter().map(|(_, w)| *w as i128).sum();
    let mid = total_weight / 2;
    let median_ms = if total_weight % 2 == 1 {
        weighted_duration_at(&sorted, mid) as f64
    } else {
        let left = weighted_duration_at(&sorted, mid - 1) as f64;
        let right = weighted_duration_at(&sorted, mid) as f64;
        (left + right) / 2.0
    };
    round_2(median_ms / 60_000.0)
}

const TTFT_HDR_BOUNDS_MS: [i64; 18] = [
    10, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 5_000, 10_000,
    30_000, 60_000,
];

fn empty_ttft_percentiles() -> TtftPercentilesDto {
    let mut buckets = Vec::with_capacity(TTFT_HDR_BOUNDS_MS.len() + 1);
    for &bound in &TTFT_HDR_BOUNDS_MS {
        buckets.push(TtftHistogramBucketDto {
            le_ms: bound,
            label: format!("<={bound}ms"),
            count: 0,
        });
    }
    buckets.push(TtftHistogramBucketDto {
        le_ms: i64::MAX,
        label: ">60000ms".to_string(),
        count: 0,
    });
    TtftPercentilesDto {
        sample_count: 0,
        p50_ms: 0,
        p95_ms: 0,
        p99_ms: 0,
        buckets,
    }
}

/// Computes exact ceiling nearest-rank `p50`/`p95`/`p99` TTFT percentiles and HDR histogram
/// buckets, suppressing counts & percentiles to zero whenever `0 < sample_count < K_ANONYMITY_MIN`.
pub fn compute_bucketed_ttft_percentiles(samples_ms: &[i64]) -> TtftPercentilesDto {
    let mut clean: Vec<i64> = samples_ms.iter().copied().filter(|v| *v >= 0).collect();
    clean.sort_unstable();
    let n = clean.len();
    if n < K_ANONYMITY_MIN {
        return empty_ttft_percentiles();
    }
    let rank_ms = |pct: usize| -> i64 {
        let idx = ((n * pct + 99) / 100).saturating_sub(1).min(n - 1);
        clean[idx]
    };

    let mut counts = vec![0usize; TTFT_HDR_BOUNDS_MS.len() + 1];
    for &sample in &clean {
        let mut placed = false;
        for (i, &bound) in TTFT_HDR_BOUNDS_MS.iter().enumerate() {
            if sample <= bound {
                counts[i] += 1;
                placed = true;
                break;
            }
        }
        if !placed {
            counts[TTFT_HDR_BOUNDS_MS.len()] += 1;
        }
    }

    let mut buckets = Vec::with_capacity(counts.len());
    for (i, &bound) in TTFT_HDR_BOUNDS_MS.iter().enumerate() {
        buckets.push(TtftHistogramBucketDto {
            le_ms: bound,
            label: format!("<={bound}ms"),
            count: counts[i],
        });
    }
    buckets.push(TtftHistogramBucketDto {
        le_ms: i64::MAX,
        label: ">60000ms".to_string(),
        count: counts[TTFT_HDR_BOUNDS_MS.len()],
    });

    TtftPercentilesDto {
        sample_count: n,
        p50_ms: rank_ms(50),
        p95_ms: rank_ms(95),
        p99_ms: rank_ms(99),
        buckets,
    }
}

fn compute_p95_latency(latencies: &[i64]) -> i64 {
    let mut sorted: Vec<i64> = latencies.iter().copied().filter(|v| *v >= 0).collect();
    let n = sorted.len();
    if n < K_ANONYMITY_MIN {
        return 0;
    }
    sorted.sort_unstable();
    let idx = ((n * 95 + 99) / 100).saturating_sub(1).min(n - 1);
    sorted[idx].max(0)
}

fn empty_activity_summary() -> ActivitySummaryDto {
    ActivitySummaryDto {
        total_transactions: 0,
        total_ai_turns: 0,
        transactions_per_active_user: 0.0,
        active_sessions: 0,
        median_active_minutes: 0.0,
        total_active_hours: 0.0,
        exports_count: 0,
        crash_free_session_pct: 0.0,
        error_rate_pct: 0.0,
        p95_latency_ms: 0,
        ttft_percentiles: empty_ttft_percentiles(),
    }
}

fn build_activity_summary(
    window_rows: &[&RollupRow],
    crash_occurrences: i64,
    event_crashes: usize,
) -> ActivitySummaryDto {
    let mut active_users = HashSet::new();
    let mut total_transactions = 0i64;
    let mut total_ai_turns = 0i64;
    let mut active_sessions = 0i64;
    let mut total_duration_ms = 0i64;
    let mut exports_count = 0i64;
    let mut total_errors = 0i64;
    let mut session_durations = Vec::new();
    let mut p95_samples = Vec::new();

    for row in window_rows {
        active_users.insert(row.install_id.as_str());
        total_transactions += row.transactions_count.max(0);
        total_ai_turns += row.turns_count.max(0);
        active_sessions += row.sessions_count.max(0);
        total_duration_ms += row.active_duration_ms.max(0);
        total_errors += row.error_count.max(0);
        if row.transaction_type == "export_artifact" {
            exports_count += row.transactions_count.max(0);
        }
        if row.active_duration_ms > 0 {
            let weight = row.sessions_count.max(1);
            let per_session_ms = row.active_duration_ms / weight;
            session_durations.push((per_session_ms, weight));
        }
        if row.p95_latency_ms > 0 {
            p95_samples.push(row.p95_latency_ms);
        }
    }

    if !active_users.is_empty() && active_users.len() < K_ANONYMITY_MIN {
        return empty_activity_summary();
    }

    let tx_per_user = if active_users.is_empty() {
        0.0
    } else {
        round_2(total_transactions as f64 / active_users.len() as f64)
    };
    let total_crashes = crash_occurrences.max(event_crashes as i64);
    let crash_free_session_pct = if active_sessions <= 0 {
        if total_crashes > 0 {
            0.0
        } else {
            100.0
        }
    } else {
        let crashed = total_crashes.min(active_sessions);
        round_2(
            ((active_sessions - crashed) as f64 / active_sessions as f64 * 100.0).clamp(0.0, 100.0),
        )
    };
    let err_denom = total_transactions.max(active_sessions);
    let error_rate_pct = if err_denom <= 0 {
        0.0
    } else {
        round_2((total_errors as f64 / err_denom as f64 * 100.0).clamp(0.0, 100.0))
    };

    let (p95_latency_ms, ttft_percentiles) = if active_users.len() < K_ANONYMITY_MIN {
        (0, empty_ttft_percentiles())
    } else {
        (
            compute_p95_latency(&p95_samples),
            compute_bucketed_ttft_percentiles(&p95_samples),
        )
    };

    ActivitySummaryDto {
        total_transactions,
        total_ai_turns,
        transactions_per_active_user: tx_per_user,
        active_sessions,
        median_active_minutes: compute_median_minutes(&session_durations),
        total_active_hours: round_2(total_duration_ms as f64 / MS_PER_HOUR as f64),
        exports_count,
        crash_free_session_pct,
        error_rate_pct,
        p95_latency_ms,
        ttft_percentiles,
    }
}

#[derive(Default)]
struct BucketAcc {
    active_users: HashSet<String>,
    logged_in_users: HashSet<String>,
    new_installs: usize,
    transactions: i64,
    ai_turns: i64,
    active_duration_ms: i64,
    errors: i64,
}

fn format_bucket_label(bucket_start_ms: i64, window: AnalyticsWindow) -> String {
    let dt = DateTime::from_timestamp_millis(bucket_start_ms).unwrap_or_else(Utc::now);
    match window {
        AnalyticsWindow::H24 => dt.format("%H:00").to_string(),
        AnalyticsWindow::D7 | AnalyticsWindow::D30 | AnalyticsWindow::D90 => {
            dt.format("%m-%d").to_string()
        }
    }
}

fn build_time_series(
    window: AnalyticsWindow,
    window_rows: &[&RollupRow],
    events: &[(String, i64, bool)],
    first_seen_ms: &HashMap<String, i64>,
    now_ms: i64,
) -> (
    Vec<ExecutiveTimeSeriesPointDto>,
    Option<H24DifferencingGuardResult>,
) {
    let step_ms = window.bucket_ms();
    let count = window.bucket_count();
    let end_bucket = now_ms.div_euclid(step_ms) * step_ms;
    let start_bucket = end_bucket - (count as i64 - 1) * step_ms;
    let mut buckets: BTreeMap<i64, BucketAcc> = BTreeMap::new();
    for idx in 0..count {
        buckets.insert(start_bucket + idx as i64 * step_ms, BucketAcc::default());
    }

    let mut window_distinct_installs: HashSet<String> = HashSet::new();
    for row in window_rows {
        let key = row.bucket_start_ms.div_euclid(step_ms) * step_ms;
        if let Some(acc) = buckets.get_mut(&key) {
            window_distinct_installs.insert(row.install_id.clone());
            acc.active_users.insert(row.install_id.clone());
            if row.auth_state == "byos_connected" || row.auth_state == "licensed" {
                acc.logged_in_users.insert(row.install_id.clone());
            }
            acc.transactions += row.transactions_count.max(0);
            acc.ai_turns += row.turns_count.max(0);
            acc.active_duration_ms += row.active_duration_ms.max(0);
            acc.errors += row.error_count.max(0);
        }
    }
    for (install_id, ts_ms, _) in events {
        let key = ts_ms.div_euclid(step_ms) * step_ms;
        if let Some(acc) = buckets.get_mut(&key) {
            window_distinct_installs.insert(install_id.clone());
            acc.active_users.insert(install_id.clone());
        }
    }
    for first_ms in first_seen_ms.values() {
        let key = first_ms.div_euclid(step_ms) * step_ms;
        if let Some(acc) = buckets.get_mut(&key) {
            acc.new_installs += 1;
        }
    }

    let mut points: Vec<ExecutiveTimeSeriesPointDto> = buckets
        .into_iter()
        .map(|(bucket_start_ms, acc)| {
            let raw_error_rate_pct = if acc.transactions <= 0 {
                0.0
            } else {
                round_2((acc.errors as f64 / acc.transactions as f64 * 100.0).clamp(0.0, 100.0))
            };
            let raw_active = acc.active_users.len();
            let raw_new = acc.new_installs;
            let raw_logged = acc.logged_in_users.len();
            let mut suppressed = false;
            let active_below_k = raw_active > 0 && raw_active < K_ANONYMITY_MIN;
            let active_users = if active_below_k {
                suppressed = true;
                0
            } else {
                raw_active
            };
            let new_installs = if raw_new > 0 && raw_new < K_ANONYMITY_MIN {
                suppressed = true;
                0
            } else {
                raw_new
            };
            let logged_in_users = if raw_logged > 0 && raw_logged < K_ANONYMITY_MIN {
                suppressed = true;
                0
            } else {
                raw_logged
            };
            let (transactions, ai_turns, active_minutes, error_rate_pct) = if active_below_k {
                (0, 0, 0.0, 0.0)
            } else {
                (
                    acc.transactions,
                    acc.ai_turns,
                    round_2(acc.active_duration_ms as f64 / 60_000.0),
                    raw_error_rate_pct,
                )
            };
            ExecutiveTimeSeriesPointDto {
                bucket_start_ms,
                bucket_label: format_bucket_label(bucket_start_ms, window),
                active_users,
                new_installs,
                logged_in_users,
                transactions,
                ai_turns,
                active_minutes,
                error_rate_pct,
                suppressed,
            }
        })
        .collect();

    let h24_guard = if window == AnalyticsWindow::H24 {
        let cohort_slices: Vec<(String, usize)> = points
            .iter()
            .map(|p| (p.bucket_label.clone(), p.active_users))
            .collect();
        let refs: Vec<(&str, usize)> = cohort_slices
            .iter()
            .map(|(k, v)| (k.as_str(), *v))
            .collect();
        let guard = guard_h24_rolling_window_differencing(window_distinct_installs.len(), &refs);
        if guard.suppressed {
            for (pt, (_, adj)) in points.iter_mut().zip(guard.adjusted_cohorts.iter()) {
                if pt.active_users != *adj {
                    pt.active_users = *adj;
                    if *adj == 0 {
                        pt.logged_in_users = 0;
                        pt.new_installs = 0;
                        pt.transactions = 0;
                        pt.ai_turns = 0;
                        pt.active_minutes = 0.0;
                        pt.error_rate_pct = 0.0;
                    }
                    pt.suppressed = true;
                }
            }
        }
        Some(guard)
    } else {
        None
    };

    (points, h24_guard)
}

fn fold_k_anonymity_buckets(
    grouped: BTreeMap<String, (HashSet<String>, i64)>,
) -> (Vec<ExecutiveCohortBucketDto>, usize) {
    let mut kept: Vec<(String, usize, i64)> = Vec::new();
    let mut other_installs: HashSet<String> = HashSet::new();
    let mut other_tx: i64 = 0;
    let mut suppressed_count = 0usize;
    let mut total_tx: i64 = 0;

    for (label, (installs, tx)) in grouped {
        total_tx += tx;
        if installs.len() >= K_ANONYMITY_MIN {
            kept.push((label, installs.len(), tx));
        } else {
            suppressed_count += 1;
            other_installs.extend(installs);
            other_tx += tx;
        }
    }
    if suppressed_count > 0 && other_installs.len() >= K_ANONYMITY_MIN {
        kept.push(("other".to_string(), other_installs.len(), other_tx));
    }
    kept.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| b.1.cmp(&a.1)));

    let disclosed_tx: i64 = kept.iter().map(|k| k.2).sum();
    let total_installs: usize = kept.iter().map(|k| k.1).sum();
    let _ = total_tx;
    let items = kept
        .into_iter()
        .map(|(label, installs_count, transactions_count)| {
            let share_pct = if disclosed_tx > 0 {
                round_1(
                    ((transactions_count as f64 / disclosed_tx as f64) * 100.0).clamp(0.0, 100.0),
                )
            } else {
                safe_pct(installs_count, total_installs)
            };
            ExecutiveCohortBucketDto {
                label,
                installs_count,
                transactions_count,
                share_pct,
            }
        })
        .collect();

    (items, suppressed_count)
}

fn build_breakdowns(
    window_rows: &[&RollupRow],
) -> (
    Vec<ExecutiveCohortBucketDto>,
    Vec<ExecutiveCohortBucketDto>,
    usize,
) {
    let mut by_tx: BTreeMap<String, (HashSet<String>, i64)> = BTreeMap::new();
    let mut by_ver: BTreeMap<String, (HashSet<String>, i64)> = BTreeMap::new();

    for row in window_rows {
        let tx_entry = by_tx
            .entry(row.transaction_type.clone())
            .or_insert_with(|| (HashSet::new(), 0));
        tx_entry.0.insert(row.install_id.clone());
        tx_entry.1 += row.transactions_count.max(0);

        let ver_key = format!("{} ({})", row.app_version, row.host_client);
        let ver_entry = by_ver.entry(ver_key).or_insert_with(|| (HashSet::new(), 0));
        ver_entry.0.insert(row.install_id.clone());
        ver_entry.1 += row.transactions_count.max(0);
    }

    let (tx_buckets, tx_sup) = fold_k_anonymity_buckets(by_tx);
    let (ver_buckets, ver_sup) = fold_k_anonymity_buckets(by_ver);
    (tx_buckets, ver_buckets, tx_sup + ver_sup)
}

fn query_executive_analytics_db(
    pool: &SqlitePool,
    window: AnalyticsWindow,
) -> Result<SuperAdminExecutiveAnalyticsDto, String> {
    let conn = pool.connection().map_err(|e| format!("db conn: {e}"))?;
    let now_ms = Utc::now().timestamp_millis();
    let step_ms = window.bucket_ms();
    let end_bucket = now_ms.div_euclid(step_ms) * step_ms;
    let window_start_ms = end_bucket - (window.bucket_count() as i64 - 1) * step_ms;
    let retention_since_ms = window_start_ms.min(now_ms - 90 * MS_PER_DAY);

    let all_first_seen = load_all_install_first_seen(&conn)?;
    let total_installed_devices = load_total_installed_devices_fast(&conn, all_first_seen.len());
    let rollups = load_rollup_rows(&conn, retention_since_ms, now_ms)?;
    let events = load_telemetry_events_min(&conn, retention_since_ms, now_ms)?;
    let crash_occurrences = load_crash_occurrences_since(&conn, window_start_ms)?;
    let offline_licenses = load_active_offline_license_tiers(&conn, now_ms);

    let mut collector = LifecycleCollector::new();
    collector.first_seen_ms = all_first_seen;
    for row in &rollups {
        collector.observe_activity(&row.install_id, row.bucket_start_ms, now_ms);
        collector.observe_identity(row);
    }
    let mut event_crashes = 0usize;
    for (install_id, ts_ms, is_crash) in &events {
        collector.observe_activity(install_id, *ts_ms, now_ms);
        if *is_crash && *ts_ms >= window_start_ms && *ts_ms <= now_ms {
            event_crashes += 1;
        }
    }

    let window_rows: Vec<&RollupRow> = rollups
        .iter()
        .filter(|r| r.bucket_start_ms >= window_start_ms && r.bucket_start_ms <= now_ms)
        .collect();
    let mut user_lifecycle = build_user_lifecycle(
        &collector,
        &offline_licenses,
        total_installed_devices,
        retention_since_ms,
        window_start_ms,
        now_ms,
    );
    let mut activity_summary =
        build_activity_summary(&window_rows, crash_occurrences, event_crashes);
    let (time_series, h24_guard) = build_time_series(
        window,
        &window_rows,
        &events,
        &collector.first_seen_ms,
        now_ms,
    );
    if let Some(guard) = h24_guard {
        if guard.suppressed {
            user_lifecycle.dau = guard.adjusted_h24_total;
            user_lifecycle.suppressed = true;
            user_lifecycle.stickiness_pct = safe_pct(user_lifecycle.dau, user_lifecycle.mau);
            if guard.adjusted_h24_total == 0 {
                activity_summary = empty_activity_summary();
            }
        }
    }
    suppress_user_lifecycle_below_k(&mut user_lifecycle);
    let (transaction_breakdown, version_distribution, suppressed_below_k_count) =
        build_breakdowns(&window_rows);

    let k_anonymity_violation_count = user_lifecycle.k_anonymity_violation_count
        + time_series
            .iter()
            .map(|p| {
                usize::from(p.active_users > 0 && p.active_users < K_ANONYMITY_MIN)
                    + usize::from(p.new_installs > 0 && p.new_installs < K_ANONYMITY_MIN)
                    + usize::from(p.logged_in_users > 0 && p.logged_in_users < K_ANONYMITY_MIN)
            })
            .sum::<usize>()
        + transaction_breakdown
            .iter()
            .filter(|b| b.installs_count > 0 && b.installs_count < K_ANONYMITY_MIN)
            .count()
        + version_distribution
            .iter()
            .filter(|b| b.installs_count > 0 && b.installs_count < K_ANONYMITY_MIN)
            .count()
        + usize::from(
            activity_summary.ttft_percentiles.sample_count > 0
                && activity_summary.ttft_percentiles.sample_count < K_ANONYMITY_MIN,
        );

    Ok(SuperAdminExecutiveAnalyticsDto {
        window: window.as_str().to_string(),
        granularity: window.granularity().to_string(),
        k_anonymity_min: K_ANONYMITY_MIN,
        suppressed_below_k_count,
        k_anonymity_violation_count,
        user_lifecycle,
        activity_summary,
        time_series,
        transaction_breakdown,
        version_distribution,
    })
}

/// `GET /api/v1/superadmin/analytics/executive?window=24h|7d|30d|90d`
pub async fn handle_get_executive_analytics(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    Query(query): Query<ExecutiveAnalyticsQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let claims = match verify_admin_session_from_headers(&headers) {
        Ok(c) => c,
        Err(err) => return map_auth_err(err, request_id),
    };
    if let Err(err) = require_admin_role(
        &claims,
        &[
            CloudAdminRole::SuperAdmin,
            CloudAdminRole::SupportAgent,
            CloudAdminRole::SkillCurator,
            CloudAdminRole::AnalystReadonly,
        ],
    ) {
        return map_auth_err(err, request_id);
    }

    let window = match AnalyticsWindow::parse(query.window.as_deref()) {
        Ok(w) => w,
        Err(msg) => {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                msg,
                Some("window"),
                request_id,
            );
        }
    };

    let pool = state.registry.pool().clone();
    match tokio::task::spawn_blocking(move || query_executive_analytics_db(&pool, window)).await {
        Ok(Ok(dto)) => {
            let val = serde_json::to_value(&dto).unwrap_or_else(|_| serde_json::json!({}));
            let (scrubbed, _) = scrub_json_server_pii(&val);
            json_ok(StatusCode::OK, scrubbed, request_id)
        }
        Ok(Err(msg)) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            msg,
            None,
            request_id,
        ),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Executive analytics worker panicked",
            None,
            request_id,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use spec_registry::SqliteWalConfig;
    use tempfile::tempdir;

    #[test]
    fn derive_local_auth_and_plan_isolates_tenants() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design").join("test-derive.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let conn = pool.connection().expect("conn");
        let now_ms = Utc::now().timestamp_millis();

        conn.execute(
            "INSERT INTO byos_accounts (
                id, tenant_id, provider_id, account_label, auth_method, credential_ref,
                is_active, switch_policy, created_at, updated_at
             ) VALUES ('byos-b', 'tenant-b', 'claude', 'work', 'oauth', 'vault://b', 1, 'manual_only', ?1, ?1)",
            params![now_ms],
        )
        .expect("insert byos b");
        conn.execute(
            "INSERT INTO cloud_offline_licenses (
                license_id, tier, subject_org, cowok_org_id, max_seats,
                issued_at, expires_at, signed_token, revoked, issued_by
             ) VALUES ('lic-b', 'ENTERPRISE', 'OrgB', 'tenant-b', 10, ?1, ?2, 'sig', 0, 'ops')",
            params![now_ms, now_ms + 86_400_000],
        )
        .expect("insert license b");

        assert_eq!(
            derive_local_auth_and_plan(&conn, Some("tenant-a"), now_ms),
            ("anonymous", "free")
        );
        assert_eq!(
            derive_local_auth_and_plan(&conn, Some("tenant-b"), now_ms),
            ("licensed", "enterprise")
        );
    }

    #[test]
    fn build_user_lifecycle_suppresses_plan_buckets_below_k_anonymity() {
        let now_ms = Utc::now().timestamp_millis();
        let mut collector = LifecycleCollector::new();
        for i in 0..5 {
            let inst = format!("sha256:0000000000000000000000000000000{i}");
            collector.latest_identity.insert(
                inst,
                (now_ms, now_ms, "anonymous".to_string(), "free".to_string()),
            );
        }
        for i in 0..2 {
            let inst = format!("sha256:1111111111111111111111111111111{i}");
            collector.latest_identity.insert(
                inst,
                (now_ms, now_ms, "licensed".to_string(), "pro".to_string()),
            );
        }

        let lifecycle = build_user_lifecycle(
            &collector,
            &HashMap::new(),
            7,
            now_ms - 30 * MS_PER_DAY,
            now_ms - 7 * MS_PER_DAY,
            now_ms,
        );
        let free_bucket = lifecycle
            .plan_breakdown
            .iter()
            .find(|b| b.plan_tier == "free")
            .expect("free bucket >= 5 kept");
        assert_eq!(free_bucket.users_count, 5);
        assert_eq!(free_bucket.share_pct, 100.0);
        assert!(
            lifecycle
                .plan_breakdown
                .iter()
                .all(|b| b.plan_tier != "pro"),
            "pro bucket with 2 users (<5) must be suppressed"
        );
    }

    #[test]
    fn build_activity_summary_does_not_mask_crashes_when_sessions_zero() {
        let summary = build_activity_summary(&[], 3, 0);
        assert_eq!(summary.active_sessions, 0);
        assert_eq!(summary.crash_free_session_pct, 0.0);

        let clean = build_activity_summary(&[], 0, 0);
        assert_eq!(clean.crash_free_session_pct, 100.0);
    }

    #[test]
    fn load_total_installed_devices_fast_canonicalizes_duplicates() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design").join("test-canon.db");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
        let conn = pool.connection().expect("conn");
        let now_ms = Utc::now().timestamp_millis();
        let raw_id = "inst_same_device_001";
        let canon_id = canonical_install_key(raw_id);
        conn.execute(
            "INSERT INTO cloud_activity_rollups (
                id, bucket_start_ms, granularity, install_id, auth_state, plan_tier,
                transaction_type, transactions_count, turns_count, active_duration_ms,
                sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at
             ) VALUES
                ('r1', ?1, 'hour', ?2, 'anonymous', 'free', 'chat_turn', 1, 1, 1000, 1, 0, 10, '1.0.0', 'cli', ?1),
                ('r2', ?1, 'hour', ?3, 'anonymous', 'free', 'chat_turn', 1, 1, 1000, 1, 0, 10, '1.0.0', 'cli', ?1)",
            params![now_ms, raw_id, canon_id],
        )
        .expect("insert duplicate device rows");

        let first_seen = load_all_install_first_seen(&conn).expect("first seen");
        assert_eq!(first_seen.len(), 1);
        assert_eq!(
            load_total_installed_devices_fast(&conn, first_seen.len()),
            1
        );
    }
}
