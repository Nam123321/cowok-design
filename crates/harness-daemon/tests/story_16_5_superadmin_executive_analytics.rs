#![cfg(feature = "cloud-control-plane")]
// @story 16.5
// @implements AC-01, AC-02, AC-05 (V40 Migration, Activity Heartbeat Zero-PII/Opt-Out/Airgap, SuperAdmin Executive Analytics & k-Anonymity >= 5)
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::{DaemonAuthState, FlowPrincipal};
use harness_daemon::lockfile::{CURRENT_SCHEMA_VERSION, DAEMON_MIN_SCHEMA_VERSION};
use harness_daemon::routes::cloud_admin_auth::{
    issue_admin_session_token, AdminSessionClaims, CloudAdminRole,
};
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;

static ENV_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn setup_daemon() -> (tempfile::TempDir, Arc<DaemonAppState>, Router) {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design").join("daemon-16-5.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let auth =
        DaemonAuthState::from_registry_root_with_pool(dir.path(), Some(registry.pool().clone()));
    let state = Arc::new(DaemonAppState::with_auth(
        registry,
        "127.0.0.1".to_string(),
        4170,
        auth,
    ));
    let router = build_router((*state).clone());
    (dir, state, router)
}

async fn send_req(
    app: &Router,
    method: Method,
    uri: &str,
    admin_tok: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("content-type", "application/json");
    if let Some(tok) = admin_tok {
        builder = builder.header("x-admin-session", tok);
    }
    let req = match body {
        Some(v) => builder.body(Body::from(v.to_string())).expect("req"),
        None => builder.body(Body::empty()).expect("req"),
    };
    let resp = app.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

fn mint_admin_token(role: CloudAdminRole, mfa_verified: bool) -> String {
    issue_admin_session_token(&AdminSessionClaims {
        jti: uuid::Uuid::new_v4().to_string(),
        subject: format!("oidc:exec-{role:?}"),
        email: "exec-ops@cowok.design".to_string(),
        role,
        mfa_verified,
        oidc_provider: "google".to_string(),
        issued_at: Utc::now().timestamp(),
        expires_at: Utc::now().timestamp() + 3600,
    })
    .expect("mint token")
}

#[tokio::test]
async fn ac01_v40_schema_heartbeat_ingest_opt_out_airgap_and_zero_pii() {
    let _env_guard = ENV_LOCK.lock().await;
    const {
        assert!(CURRENT_SCHEMA_VERSION >= 40);
        assert!(DAEMON_MIN_SCHEMA_VERSION >= 40);
    }

    let (_dir, state, router) = setup_daemon();
    {
        let conn = state.registry.pool().connection().expect("conn");
        let table_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='cloud_activity_rollups'",
                [],
                |r| r.get(0),
            )
            .expect("table check");
        assert_eq!(table_exists, 1);

        let idx_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND tbl_name='cloud_activity_rollups' AND name LIKE 'idx_cloud_activity_%'",
                [],
                |r| r.get(0),
            )
            .expect("idx check");
        assert_eq!(idx_count, 3);
    }

    // 1. Valid Zero-PII heartbeat is accepted & persisted with hashed install_id
    let raw_install = "inst_plain_alpha_123456";
    let (st_ok, body_ok) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": raw_install,
            "authState": "byos_connected",
            "planTier": "pro",
            "transactionType": "ui_generate",
            "transactionsCount": 4,
            "turnsCount": 12,
            "activeDurationMs": 180_000,
            "sessionsCount": 2,
            "errorCount": 0,
            "p95LatencyMs": 420,
            "appVersion": "1.2.0",
            "hostClient": "standalone"
        })),
    )
    .await;
    assert_eq!(st_ok, StatusCode::OK, "heartbeat ok: {body_ok}");
    assert_eq!(body_ok["data"]["accepted"], true);
    assert_eq!(body_ok["data"]["reason"], "recorded");

    {
        let conn = state.registry.pool().connection().expect("conn");
        let (stored_install, row_count): (String, i64) = conn
            .query_row(
                "SELECT install_id, COUNT(*) FROM cloud_activity_rollups",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("rollup query");
        assert_eq!(row_count, 1);
        assert_ne!(
            stored_install, raw_install,
            "install_id must be stored hashed"
        );
        assert!(stored_install.starts_with("sha256:"));
    }

    // 2. Rejects forbidden PII keys & embedded PII without persisting
    let (st_pii_key, body_pii_key) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": "inst_plain_beta_123456",
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 1,
            "activeDurationMs": 1000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 100,
            "appVersion": "1.2.0",
            "hostClient": "cli",
            "email": "leak@example.com"
        })),
    )
    .await;
    assert_eq!(
        st_pii_key,
        StatusCode::BAD_REQUEST,
        "pii key rejected: {body_pii_key}"
    );
    assert_eq!(body_pii_key["error"]["code"], "VALIDATION_ERROR");

    let (st_pii_val, body_pii_val) = send_req(
        &router,
        Method::POST,
        "/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": "inst_plain_beta_123456",
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 1,
            "activeDurationMs": 1000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 100,
            "appVersion": "/Users/alice/secret",
            "hostClient": "cli"
        })),
    )
    .await;
    assert_eq!(
        st_pii_val,
        StatusCode::BAD_REQUEST,
        "embedded path rejected: {body_pii_val}"
    );

    // 3. COWOK_AIRGAPPED=1 drops cleanly (200 accepted: false, droppedReason: airgapped)
    std::env::set_var("COWOK_AIRGAPPED", "1");
    let (st_air, body_air) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": "inst_airgap_gamma_123",
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 1,
            "activeDurationMs": 1000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 100,
            "appVersion": "1.2.0",
            "hostClient": "cli"
        })),
    )
    .await;
    std::env::remove_var("COWOK_AIRGAPPED");
    assert_eq!(st_air, StatusCode::OK, "airgap ack: {body_air}");
    assert_eq!(body_air["data"]["accepted"], false);
    assert_eq!(body_air["data"]["droppedReason"], "airgapped");

    // 4. Opt-out in telemetry_preferences drops cleanly without persisting
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "UPDATE telemetry_preferences SET telemetry_enabled = 0 WHERE id = 'default'",
            [],
        )
        .expect("opt out");
    }
    let (st_opt, body_opt) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": "inst_optout_delta_123",
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 1,
            "activeDurationMs": 1000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 100,
            "appVersion": "1.2.0",
            "hostClient": "cli"
        })),
    )
    .await;
    assert_eq!(st_opt, StatusCode::OK, "opt-out ack: {body_opt}");
    assert_eq!(body_opt["data"]["accepted"], false);
    assert_eq!(body_opt["data"]["droppedReason"], "telemetry_disabled");

    let count_after: i64 = state
        .registry
        .pool()
        .connection()
        .expect("conn")
        .query_row("SELECT COUNT(*) FROM cloud_activity_rollups", [], |r| {
            r.get(0)
        })
        .expect("count");
    assert_eq!(
        count_after, 1,
        "rejected/dropped heartbeats must not persist"
    );
}

#[tokio::test]
async fn ac02_ac05_executive_analytics_auth_empty_db_retention_and_k_anonymity() {
    let _env_guard = ENV_LOCK.lock().await;
    let (_dir, state, router) = setup_daemon();

    // 1. Auth fail-closed: missing token -> 401; non-MFA token -> 401 MFA_REQUIRED
    let (st_unauth, _) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=7d",
        None,
        None,
    )
    .await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    let no_mfa_tok = mint_admin_token(CloudAdminRole::SuperAdmin, false);
    let (st_no_mfa, body_no_mfa) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=7d",
        Some(&no_mfa_tok),
        None,
    )
    .await;
    assert_eq!(st_no_mfa, StatusCode::UNAUTHORIZED);
    assert_eq!(body_no_mfa["error"]["code"], "MFA_REQUIRED");

    // 2. Empty DB zero-division safety + invalid window -> 400 VALIDATION_ERROR
    let super_tok = mint_admin_token(CloudAdminRole::SuperAdmin, true);
    let (st_bad_win, body_bad_win) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=foo",
        Some(&super_tok),
        None,
    )
    .await;
    assert_eq!(st_bad_win, StatusCode::BAD_REQUEST);
    assert_eq!(body_bad_win["error"]["code"], "VALIDATION_ERROR");

    let (st_empty, body_empty) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=24h",
        Some(&super_tok),
        None,
    )
    .await;
    assert_eq!(st_empty, StatusCode::OK, "empty db ok: {body_empty}");
    assert_eq!(body_empty["data"]["granularity"], "hour");
    assert_eq!(
        body_empty["data"]["timeSeries"].as_array().unwrap().len(),
        24
    );
    assert_eq!(body_empty["data"]["userLifecycle"]["dau"], 0);
    assert_eq!(body_empty["data"]["userLifecycle"]["stickinessPct"], 0.0);
    assert_eq!(body_empty["data"]["userLifecycle"]["retentionD1Pct"], 0.0);
    assert_eq!(
        body_empty["data"]["activitySummary"]["crashFreeSessionPct"],
        100.0
    );
    assert_eq!(body_empty["data"]["activitySummary"]["errorRatePct"], 0.0);

    // 3. Seed realistic multi-cohort rollups + D1/D7 retention + k<5 version & tx suppression
    let now_ms = Utc::now().timestamp_millis();
    let day_ms: i64 = 86_400_000;
    let today_bucket = now_ms.div_euclid(day_ms) * day_ms;
    {
        let conn = state.registry.pool().connection().expect("conn");
        // 6 installs in `ui_generate` & `v2.0.0 (desktop)` (>= k=5):
        // All 6 installed 10 days ago; 3 returned at D1 (day -9), 2 returned at D7 (day -3), all 6 active today.
        for i in 0..6 {
            let inst = format!("sha256:0000000000000000000000000000000{i}");
            let auth = if i < 2 {
                "licensed"
            } else if i < 4 {
                "byos_connected"
            } else {
                "anonymous"
            };
            let plan = if i < 2 { "pro" } else { "free" };
            // Day -10 initial install
            conn.execute(
                "INSERT INTO cloud_activity_rollups
                    (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                 VALUES (?1, ?2, 'day', ?3, ?4, ?5, 'ui_generate', 5, 10, 300000, 1, 0, 210, '2.0.0', 'desktop', ?2)",
                params![format!("r-init-{i}"), today_bucket - 10 * day_ms, inst, auth, plan],
            ).unwrap();
            // Today activity
            conn.execute(
                "INSERT INTO cloud_activity_rollups
                    (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                 VALUES (?1, ?2, 'day', ?3, ?4, ?5, 'ui_generate', 10, 20, 600000, 2, 1, 350, '2.0.0', 'desktop', ?2)",
                params![format!("r-now-{i}"), today_bucket, inst, auth, plan],
            ).unwrap();
            if i < 3 {
                // D1 return (day -9)
                conn.execute(
                    "INSERT INTO cloud_activity_rollups
                        (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                     VALUES (?1, ?2, 'day', ?3, ?4, ?5, 'ui_generate', 3, 6, 120000, 1, 0, 240, '2.0.0', 'desktop', ?2)",
                    params![format!("r-d1-{i}"), today_bucket - 9 * day_ms, inst, auth, plan],
                ).unwrap();
            }
            if i < 2 {
                // D7 return (day -3)
                conn.execute(
                    "INSERT INTO cloud_activity_rollups
                        (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                     VALUES (?1, ?2, 'day', ?3, ?4, ?5, 'ui_generate', 2, 4, 120000, 1, 0, 260, '2.0.0', 'desktop', ?2)",
                    params![format!("r-d7-{i}"), today_bucket - 3 * day_ms, inst, auth, plan],
                ).unwrap();
            }
        }

        // 2 installs (< 5) on secret canary version & `export_artifact` -> MUST be folded into `other`
        for j in 0..2 {
            let inst = format!("sha256:1111111111111111111111111111111{j}");
            conn.execute(
                "INSERT INTO cloud_activity_rollups
                    (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                 VALUES (?1, ?2, 'day', ?3, 'byos_connected', 'team', 'export_artifact', 4, 0, 180000, 1, 0, 180, '0.0.1-secret-canary', 'cursor', ?2)",
                params![format!("r-sec-{j}"), today_bucket, inst],
            ).unwrap();
        }
    }

    // Verify all 4 admin roles can read executive analytics
    for role in [
        CloudAdminRole::SuperAdmin,
        CloudAdminRole::SupportAgent,
        CloudAdminRole::SkillCurator,
        CloudAdminRole::AnalystReadonly,
    ] {
        let tok = mint_admin_token(role, true);
        let (st, _) = send_req(
            &router,
            Method::GET,
            "/v1/admin/analytics/executive?window=30d",
            Some(&tok),
            None,
        )
        .await;
        assert_eq!(
            st,
            StatusCode::OK,
            "role {role:?} must read executive analytics"
        );
    }

    let (st_30d, body_30d) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=30d",
        Some(&super_tok),
        None,
    )
    .await;
    assert_eq!(st_30d, StatusCode::OK, "30d analytics: {body_30d}");
    let data = &body_30d["data"];
    assert_eq!(data["window"], "30d");
    assert_eq!(data["granularity"], "day");
    assert_eq!(data["timeSeries"].as_array().unwrap().len(), 30);
    assert_eq!(data["kAnonymityMin"], 5);
    assert_eq!(data["suppressedBelowKCount"], 2);
    assert_eq!(data["userLifecycle"]["totalInstalledDevices"], 8);
    assert_eq!(data["userLifecycle"]["newInstallsWindow"], 8);
    assert_eq!(data["userLifecycle"]["loggedInUsers"], 6);
    // licensedUsers is 4 (< k=5), so Story 18.4 k-anonymity suppresses it to 0 with 0 violations
    assert_eq!(data["userLifecycle"]["licensedUsers"], 0);
    assert_eq!(data["userLifecycle"]["suppressed"], true);
    assert_eq!(data["kAnonymityViolationCount"], 0);
    assert_eq!(data["userLifecycle"]["dau"], 8);
    assert_eq!(data["userLifecycle"]["mau"], 8);
    assert_eq!(data["userLifecycle"]["stickinessPct"], 100.0);
    // 3/6 D1 retained (2 new installs today aren't eligible for D1/D7!) -> 50.0%
    assert_eq!(data["userLifecycle"]["retentionD1Pct"], 50.0);
    // 2/6 D7 retained -> 33.3%
    assert_eq!(data["userLifecycle"]["retentionD7Pct"], 33.3);
    assert_eq!(data["activitySummary"]["exportsCount"], 8);
    assert!(
        data["activitySummary"]["totalTransactions"]
            .as_i64()
            .unwrap()
            > 0
    );
    assert!(data["activitySummary"]["totalAiTurns"].as_i64().unwrap() > 0);
    assert!(data["activitySummary"]["p95LatencyMs"].as_i64().unwrap() >= 260);

    // Secret <5 label must NOT leak into versionDistribution or transactionBreakdown,
    // and when folded suppressed installs < 5, `"other"` MUST also be withheld completely!
    let raw_json = body_30d.to_string();
    assert!(!raw_json.contains("0.0.1-secret-canary"));
    assert!(!raw_json.contains("export_artifact"));
    let ver_labels: Vec<&str> = data["versionDistribution"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|v| v["label"].as_str())
        .collect();
    assert!(ver_labels.contains(&"2.0.0 (desktop)"));
    assert!(
        !ver_labels.contains(&"other"),
        "other bucket with <5 installs must be withheld to prevent k-anonymity leak"
    );
    let tx_labels: Vec<&str> = data["transactionBreakdown"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|v| v["label"].as_str())
        .collect();
    assert!(tx_labels.contains(&"ui_generate"));
    assert!(
        !tx_labels.contains(&"other"),
        "other transaction bucket with <5 installs must be withheld"
    );
}

#[tokio::test]
async fn p1_p2_hardening_non_hex_install_key_ascii_bounds_v40_check_and_weighted_median() {
    let _env_guard = ENV_LOCK.lock().await;
    let (_dir, state, router) = setup_daemon();

    // 1. P1 #1: Crafted 39-char non-hex "sha256:alice_..." MUST be hashed, never stored verbatim
    let crafted_install = "sha256:alice_macbook_pro_12345678901234";
    assert_eq!(crafted_install.len(), 39);
    let (st_crafted, body_crafted) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": crafted_install,
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 2,
            "activeDurationMs": 60_000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 120,
            "appVersion": "1.2.3+build.1",
            "hostClient": "cowok-desktop_1"
        })),
    )
    .await;
    assert_eq!(
        st_crafted,
        StatusCode::OK,
        "crafted key hashed ok: {body_crafted}"
    );
    {
        let conn = state.registry.pool().connection().expect("conn");
        let stored_id: String = conn
            .query_row(
                "SELECT install_id FROM cloud_activity_rollups LIMIT 1",
                [],
                |r| r.get(0),
            )
            .expect("query stored install_id");
        assert_ne!(stored_id, crafted_install);
        assert!(stored_id.starts_with("sha256:"));
        assert_eq!(stored_id.len(), 39);
        assert!(stored_id[7..]
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));

        // 2. P2 #6: V40 CHECK constraint rejects negative counters at DB layer
        let neg_res = conn.execute(
            "INSERT INTO cloud_activity_rollups
                (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
             VALUES ('neg-1', 1000, 'hour', 'sha256:00000000000000000000000000000000', 'anonymous', 'free', 'chat_turn', -1, 0, 0, 0, 0, 0, '1.0.0', 'cli', 1000)",
            [],
        );
        assert!(
            neg_res.is_err(),
            "V40 CHECK must reject negative transactions_count"
        );
    }

    // 3. P2 #6: appVersion / hostClient reject control chars & non-ASCII
    let (st_bad_ver, body_bad_ver) = send_req(
        &router,
        Method::POST,
        "/api/v1/telemetry/activity-heartbeat",
        None,
        Some(json!({
            "installId": "inst_ascii_check_01",
            "authState": "anonymous",
            "planTier": "free",
            "transactionType": "chat_turn",
            "transactionsCount": 1,
            "turnsCount": 1,
            "activeDurationMs": 60_000,
            "sessionsCount": 1,
            "errorCount": 0,
            "p95LatencyMs": 100,
            "appVersion": "1.2.0\nEvil",
            "hostClient": "cli"
        })),
    )
    .await;
    assert_eq!(
        st_bad_ver,
        StatusCode::BAD_REQUEST,
        "bad appVersion: {body_bad_ver}"
    );
    assert_eq!(body_bad_ver["error"]["code"], "VALIDATION_ERROR");

    // 4. P2 #8: Median active minutes weighted by sessions_count (seeded with >= 5 distinct installs for k>=5 anonymity)
    // Row A: 10 sessions * 1 min = 600_000 ms (per-session = 1 min, weight = 10)
    // Row B: 1 session * 20 min = 1_200_000 ms (per-session = 20 min, weight = 1)
    // Rows C, D + existing crafted_install: 3 installs * 1 session * 1 min (weight = 3)
    // Total distinct installs = 5 (>= k=5), total weight = 14 (13 @ 1 min, 1 @ 20 min) -> weighted median = 1.0 min!
    let now_ms = Utc::now().timestamp_millis();
    let hour_ms: i64 = 3_600_000;
    let bucket_now = (now_ms / hour_ms) * hour_ms;
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO cloud_activity_rollups
                (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
             VALUES
                ('w-a', ?1, 'hour', 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'anonymous', 'free', 'chat_turn', 10, 10, 600000, 10, 0, 100, '1.0.0', 'cli', ?1),
                ('w-b', ?1, 'hour', 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'anonymous', 'free', 'chat_turn', 1, 1, 1200000, 1, 0, 100, '1.0.0', 'cli', ?1),
                ('w-c', ?1, 'hour', 'sha256:cccccccccccccccccccccccccccccccc', 'anonymous', 'free', 'chat_turn', 1, 1, 60000, 1, 0, 100, '1.0.0', 'cli', ?1),
                ('w-d', ?1, 'hour', 'sha256:dddddddddddddddddddddddddddddddd', 'anonymous', 'free', 'chat_turn', 1, 1, 60000, 1, 0, 100, '1.0.0', 'cli', ?1)",
            params![bucket_now],
        )
        .unwrap();
    }
    let super_tok = mint_admin_token(CloudAdminRole::SuperAdmin, true);
    let (st_exec, body_exec) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=24h",
        Some(&super_tok),
        None,
    )
    .await;
    assert_eq!(st_exec, StatusCode::OK, "exec ok: {body_exec}");
    assert_eq!(
        body_exec["data"]["activitySummary"]["medianActiveMinutes"], 1.0,
        "median must be weighted by sessions_count"
    );
}

async fn send_session_req(
    app: &Router,
    method: Method,
    uri: &str,
    session_tok: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", session_tok)
        .header("content-type", "application/json");
    if uri.contains("/mcp/") {
        builder = builder.header("x-mcp-host-client", "cursor");
    }
    let req = match body {
        Some(v) => builder.body(Body::from(v.to_string())).expect("req"),
        None => builder.body(Body::empty()).expect("req"),
    };
    let resp = app.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

async fn wait_for_rollup_count(pool: &SqlitePool, expected: i64) -> i64 {
    for _ in 0..100 {
        let count: i64 = pool
            .connection()
            .expect("conn")
            .query_row("SELECT COUNT(*) FROM cloud_activity_rollups", [], |r| {
                r.get(0)
            })
            .expect("count");
        if count >= expected {
            return count;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    pool.connection()
        .expect("conn")
        .query_row("SELECT COUNT(*) FROM cloud_activity_rollups", [], |r| {
            r.get(0)
        })
        .expect("count")
}

#[tokio::test]
async fn real_route_collectors_persist_when_opted_in_respect_opt_out_and_feed_executive_analytics()
{
    let _env_guard = ENV_LOCK.lock().await;
    std::env::remove_var("COWOK_AIRGAPPED");
    std::env::remove_var("COWOK_TELEMETRY");

    let (_dir, state, router) = setup_daemon();
    let editor_tok = format!("sess-165-ed-{}", uuid::Uuid::new_v4());
    state.auth.insert_session(
        editor_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "designer-165".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );

    // Create a real project and seed an active BYOS account
    let (st_proj, proj_body) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/projects",
        &editor_tok,
        Some(json!({
            "slug": "telemetry-e2e-proj",
            "name": "Telemetry E2E Project",
            "product_brief": "Verify real route telemetry collection"
        })),
    )
    .await;
    assert_eq!(st_proj, StatusCode::CREATED, "project create: {proj_body}");
    let project_id = proj_body["id"].as_str().expect("project id").to_string();

    let now_ms = Utc::now().timestamp_millis();
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO byos_accounts (
                id, tenant_id, provider_id, account_label, auth_method, credential_ref,
                is_active, switch_policy, created_at, updated_at
             ) VALUES ('byos-1', 'tenant-alpha', 'claude', 'work', 'oauth', 'vault://ref', 1, 'manual_only', ?1, ?1)",
            params![now_ms],
        )
        .expect("seed active byos");
    }

    // 1. Real daemon routes (HTML export + MCP RPC) auto-record rollups when telemetry_enabled = 1
    let export_payload = json!({
        "projectId": project_id,
        "title": "Telemetry Verification Bundle",
        "html": "<section data-slide=\"1\"><h1>Telemetry E2E</h1></section>",
        "enablePresenter": true,
        "overrideQcWarning": true
    });
    let (st_exp1, body_exp1) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/export/html-bundle",
        &editor_tok,
        Some(export_payload.clone()),
    )
    .await;
    assert_eq!(st_exp1, StatusCode::OK, "html export 1: {body_exp1}");

    let (st_mcp1, body_mcp1) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/mcp/rpc",
        &editor_tok,
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/list",
            "params": {}
        })),
    )
    .await;
    assert_eq!(st_mcp1, StatusCode::OK, "mcp rpc 1: {body_mcp1}");

    assert_eq!(
        wait_for_rollup_count(state.registry.pool(), 2).await,
        2,
        "real export + mcp routes must automatically persist 2 rollup rows"
    );

    {
        let conn = state.registry.pool().connection().expect("conn");
        let mut stmt = conn
            .prepare(
                "SELECT transaction_type, auth_state, plan_tier, install_id, app_version, host_client
                 FROM cloud_activity_rollups
                 ORDER BY transaction_type ASC",
            )
            .expect("prepare");
        let rows: Vec<(String, String, String, String, String, String)> = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            })
            .expect("query")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].0, "export_artifact");
        assert_eq!(rows[0].1, "byos_connected");
        assert_eq!(rows[0].2, "free");
        assert!(rows[0].3.starts_with("sha256:"));
        assert_eq!(rows[0].4, env!("CARGO_PKG_VERSION"));
        assert_eq!(rows[0].5, "workbench");

        assert_eq!(rows[1].0, "mcp_call");
        assert_eq!(rows[1].1, "byos_connected");
        assert_eq!(rows[1].2, "free");
        assert_eq!(rows[1].5, "cursor");
    }

    // 2. Active offline license upgrades derived auth_state -> "licensed" & plan_tier -> "pro"
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO cloud_offline_licenses (
                license_id, tier, subject_org, cowok_org_id, max_seats,
                issued_at, expires_at, signed_token, revoked, issued_by
             ) VALUES ('lic-165', 'PRO', 'Acme', 'org-1', 5, ?1, ?2, 'sig-token', 0, 'ops')",
            params![now_ms, now_ms + 86_400_000],
        )
        .expect("seed active license");
    }
    let (st_exp2, _) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/export/html-bundle",
        &editor_tok,
        Some(export_payload.clone()),
    )
    .await;
    assert_eq!(st_exp2, StatusCode::OK);
    assert_eq!(wait_for_rollup_count(state.registry.pool(), 3).await, 3);

    {
        let conn = state.registry.pool().connection().expect("conn");
        let (auth_state, plan_tier): (String, String) = conn
            .query_row(
                "SELECT auth_state, plan_tier FROM cloud_activity_rollups ORDER BY created_at DESC, rowid DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("latest rollup");
        assert_eq!(auth_state, "licensed");
        assert_eq!(plan_tier, "pro");
    }

    // 3. Executive analytics endpoint reflects all real collected metrics
    let super_tok = mint_admin_token(CloudAdminRole::SuperAdmin, true);
    let (st_exec, body_exec) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=24h",
        Some(&super_tok),
        None,
    )
    .await;
    assert_eq!(st_exec, StatusCode::OK, "executive analytics: {body_exec}");
    // Verify raw rollup table recorded all 3 transactions & 2 exports before k>=5 suppression
    {
        let conn = state.registry.pool().connection().expect("conn");
        let (raw_tx, raw_exp): (i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(transactions_count), 0),
                        COALESCE(SUM(CASE WHEN transaction_type = 'export_artifact' THEN transactions_count ELSE 0 END), 0)
                 FROM cloud_activity_rollups",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("raw rollup sums");
        assert_eq!(raw_tx, 3);
        assert_eq!(raw_exp, 2);
    }
    // Single install (< k=5) MUST be suppressed to 0 across both activitySummary and userLifecycle with 0 k-anonymity violations
    assert_eq!(body_exec["data"]["activitySummary"]["totalTransactions"], 0);
    assert_eq!(body_exec["data"]["activitySummary"]["exportsCount"], 0);
    assert_eq!(
        body_exec["data"]["activitySummary"]["transactionsPerActiveUser"],
        0.0
    );
    assert_eq!(
        body_exec["data"]["userLifecycle"]["totalInstalledDevices"],
        0
    );
    assert_eq!(body_exec["data"]["userLifecycle"]["licensedUsers"], 0);
    assert_eq!(body_exec["data"]["userLifecycle"]["dau"], 0);
    assert_eq!(body_exec["data"]["userLifecycle"]["suppressed"], true);
    assert_eq!(body_exec["data"]["kAnonymityViolationCount"], 0);

    // 4. Opt-out (telemetry_enabled = 0) inserts 0 new rows
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "UPDATE telemetry_preferences SET telemetry_enabled = 0 WHERE id = 'default'",
            [],
        )
        .expect("disable telemetry");
    }
    let (st_exp3, _) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/export/html-bundle",
        &editor_tok,
        Some(export_payload.clone()),
    )
    .await;
    assert_eq!(st_exp3, StatusCode::OK);
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let count_after_opt_out: i64 = state
        .registry
        .pool()
        .connection()
        .expect("conn")
        .query_row("SELECT COUNT(*) FROM cloud_activity_rollups", [], |r| {
            r.get(0)
        })
        .expect("count");
    assert_eq!(
        count_after_opt_out, 3,
        "opt-out must insert 0 new rollup rows"
    );

    // 5. Airgapped env (COWOK_AIRGAPPED=1) inserts 0 new rows even if DB preference is enabled
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "UPDATE telemetry_preferences SET telemetry_enabled = 1 WHERE id = 'default'",
            [],
        )
        .expect("re-enable telemetry");
    }
    std::env::set_var("COWOK_AIRGAPPED", "1");
    let (st_exp4, _) = send_session_req(
        &router,
        Method::POST,
        "/api/v1/export/html-bundle",
        &editor_tok,
        Some(export_payload),
    )
    .await;
    std::env::remove_var("COWOK_AIRGAPPED");
    assert_eq!(st_exp4, StatusCode::OK);
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let count_after_airgap: i64 = state
        .registry
        .pool()
        .connection()
        .expect("conn")
        .query_row("SELECT COUNT(*) FROM cloud_activity_rollups", [], |r| {
            r.get(0)
        })
        .expect("count");
    assert_eq!(
        count_after_airgap, 3,
        "COWOK_AIRGAPPED=1 must insert 0 new rollup rows"
    );
}
