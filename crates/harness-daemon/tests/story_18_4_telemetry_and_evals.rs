// @story 18.4
// @implements AC-01, AC-02 (Dedicated Bounded Telemetry WAL Store, /api/v1/harness/* & Hardened Plane 2 Analytics)
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::harness_telemetry::{
    record_cache_miss_event_to_store, CacheMissEventInput, TelemetryStore,
    TelemetryStoreEventInput, MAX_RETENTION_DAYS, MAX_TELEMETRY_ROWS,
};
use harness_daemon::routes::support_telemetry::{
    record_harness_usage_events_v2_nonblocking, HarnessSessionDiagDelta, HarnessUsageEventInput,
};
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin::{
    evaluate_canary_auto_rollback, evaluate_canary_auto_rollback_db, CanaryAutoRollbackInput,
};
#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin_analytics::{
    compute_bucketed_ttft_percentiles, emit_quantized_telemetry_outbox_event,
    guard_h24_rolling_window_differencing, quantize_telemetry_band,
    sanitize_telemetry_outbox_payload, suppress_user_lifecycle_below_k, UserLifecycleDto,
};
#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin_auth::{
    issue_admin_session_token, AdminSessionClaims, CloudAdminRole,
};

struct TestCtx {
    tmp: TempDir,
    state: Arc<DaemonAppState>,
    router: Router,
    token_a: String,
    token_b: String,
    tenant_a: String,
    project_a: String,
}

fn setup_test_ctx() -> TestCtx {
    let tmp = TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let state = Arc::new(DaemonAppState::new(registry, "127.0.0.1".into(), 4184));
    let tenant_a = "tenant-18-4-alpha".to_string();
    let tenant_b = "tenant-18-4-beta".to_string();
    let project_a = Uuid::new_v4().to_string();
    let project_b = Uuid::new_v4().to_string();
    let ws_base = tmp.path().canonicalize().expect("canon");
    let ws_a = ws_base.join("proj-a");
    let ws_b = ws_base.join("proj-b");
    std::fs::create_dir_all(&ws_a).expect("mkdir ws_a");
    std::fs::create_dir_all(&ws_b).expect("mkdir ws_b");
    let now = Utc::now().timestamp_millis();

    {
        let conn = pool.connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Wave 4 Alpha', ?4, 'Telemetry test workspace A', 'ACTIVE', ?5, ?5)",
            params![project_a, tenant_a, format!("w4a-{}", &project_a[..8]), ws_a.display().to_string(), now],
        )
        .expect("seed project a");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Wave 4 Beta', ?4, 'Telemetry test workspace B', 'ACTIVE', ?5, ?5)",
            params![project_b, tenant_b, format!("w4b-{}", &project_b[..8]), ws_b.display().to_string(), now],
        )
        .expect("seed project b");
    }

    let token_a = format!("sess-18-4-a-{}", Uuid::new_v4());
    state.auth.insert_session(
        token_a.clone(),
        FlowPrincipal {
            tenant_id: tenant_a.clone(),
            user_id: "user-a".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let token_b = format!("sess-18-4-b-{}", Uuid::new_v4());
    state.auth.insert_session(
        token_b.clone(),
        FlowPrincipal {
            tenant_id: tenant_b,
            user_id: "user-b".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    TestCtx {
        tmp,
        state,
        router,
        token_a,
        token_b,
        tenant_a,
        project_a,
    }
}

async fn send_json(
    router: &Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    extra_header: Option<(&str, &str)>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req_builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4184")
        .header("origin", "http://127.0.0.1:4184")
        .header("content-type", "application/json");
    if let Some(tok) = token {
        req_builder = req_builder.header("x-cowok-session-token", tok);
    }
    if let Some((hk, hv)) = extra_header {
        req_builder = req_builder.header(hk, hv);
    }
    let body_bytes = body
        .map(|b| Body::from(b.to_string()))
        .unwrap_or_else(Body::empty);
    let resp = router
        .clone()
        .oneshot(req_builder.body(body_bytes).expect("build request"))
        .await
        .expect("execute request");
    let status = resp.status();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .expect("collect")
        .to_bytes();
    let parsed: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes) }));
    (status, parsed)
}

#[test]
fn dedicated_telemetry_wal_store_benchmark_and_bounded_retention_pruning() {
    let tmp = TempDir::new().expect("tempdir");
    let store = TelemetryStore::open(tmp.path()).expect("open dedicated telemetry store");
    assert_eq!(
        store.db_path(),
        tmp.path().join(".cowok-design/telemetry.sqlite3")
    );
    assert_eq!(MAX_TELEMETRY_ROWS, 50_000);
    assert_eq!(MAX_RETENTION_DAYS, 30);

    // Benchmark 100 WAL writes -> p95 must be strictly < 25ms
    let mut durations_us = Vec::with_capacity(100);
    for i in 0..100 {
        let elapsed_us = store
            .record_event(&TelemetryStoreEventInput {
                tenant_id: "tenant-bench".into(),
                project_id: "proj-bench".into(),
                session_id: "sess-bench".into(),
                stage_name: "BOT_FLEET".into(),
                entity_kind: "skill".into(),
                entity_id: "creative-direction".into(),
                visibility_bucket: "official_catalog".into(),
                jit_hit_kind: "first_try_hit".into(),
                applied_to_output: 1,
                tokens_in: 1200 + i,
                tokens_out: 300,
                cached_tokens: 900,
                latency_ms: 42,
                telemetry_source: "provider_actual".into(),
                model_id: Some("claude-sonnet-4".into()),
                created_at_ms: None,
            })
            .expect("record event");
        durations_us.push(elapsed_us);
    }
    durations_us.sort_unstable();
    let p95_us = durations_us[94];
    let p95_ms = p95_us as f64 / 1000.0;
    assert!(
        p95_ms < 25.0,
        "telemetry.sqlite3 wal_write_p95 must be < 25ms, got {p95_ms:.3}ms"
    );
    assert!(store.wal_write_p95_ms() < 25.0);
    assert_eq!(store.retention_count().expect("count"), 100);

    // Simulated max-cap bounded retention helper trims oldest rows above cap
    for i in 0..30 {
        store
            .record_event_with_max_rows(
                &TelemetryStoreEventInput {
                    tenant_id: "tenant-bench".into(),
                    project_id: "proj-bench".into(),
                    session_id: "sess-bench".into(),
                    stage_name: "BOT_FLEET".into(),
                    entity_kind: "tool".into(),
                    entity_id: format!("tool-{i}"),
                    visibility_bucket: "official_catalog".into(),
                    jit_hit_kind: "first_try_hit".into(),
                    applied_to_output: 1,
                    tokens_in: 100,
                    tokens_out: 50,
                    cached_tokens: 0,
                    latency_ms: 10,
                    telemetry_source: "unmeasured_cli".into(),
                    model_id: None,
                    created_at_ms: None,
                },
                25,
            )
            .expect("record with cap");
    }
    assert_eq!(
        store.retention_count().expect("capped count"),
        25,
        "auto-pruning must bound telemetry rows to simulated max cap"
    );

    // Seed an expired row (> 30 days old) and verify prune_retention() removes it directly
    let old_ts = Utc::now().timestamp_millis() - 35 * 86_400_000;
    store
        .record_event(&TelemetryStoreEventInput {
            tenant_id: "tenant-bench".into(),
            project_id: "proj-bench".into(),
            session_id: "sess-old".into(),
            stage_name: "BOT_FLEET".into(),
            entity_kind: "skill".into(),
            entity_id: "stale-skill".into(),
            visibility_bucket: "official_catalog".into(),
            jit_hit_kind: "injected_unused".into(),
            applied_to_output: 0,
            tokens_in: 10,
            tokens_out: 10,
            cached_tokens: 0,
            latency_ms: 5,
            telemetry_source: "unmeasured_cli".into(),
            model_id: None,
            created_at_ms: Some(old_ts),
        })
        .expect("insert expired row");
    assert_eq!(store.retention_count().expect("before prune"), 26);
    let pruned = store.prune_retention().expect("prune_retention");
    assert_eq!(
        pruned, 1,
        "prune_retention must drop rows older than 30 days"
    );
    assert_eq!(store.retention_count().expect("after prune"), 25);

    // Symlink check (O_NOFOLLOW) rejects symlinked telemetry.sqlite3
    #[cfg(unix)]
    {
        let sym_tmp = TempDir::new().expect("sym tempdir");
        let cowok_dir = sym_tmp.path().join(".cowok-design");
        std::fs::create_dir_all(&cowok_dir).expect("mkdir");
        let target = sym_tmp.path().join("outside.sqlite3");
        std::fs::write(&target, b"").expect("touch");
        std::os::unix::fs::symlink(&target, cowok_dir.join("telemetry.sqlite3"))
            .expect("create symlink");
        let err = TelemetryStore::open(sym_tmp.path())
            .err()
            .expect("symlinked telemetry.sqlite3 must fail closed");
        assert!(
            err.contains("O_NOFOLLOW") || err.contains("SYMLINK"),
            "expected symlink rejection, got: {err}"
        );
    }
}

#[tokio::test]
async fn harness_routes_enforce_tenant_isolation_truthful_null_ratio_cache_miss_causes_and_finops()
{
    let ctx = setup_test_ctx();
    let sid_cli = format!("sess-cli-{}", &Uuid::new_v4().to_string()[..8]);
    let sid_actual = format!("sess-act-{}", &Uuid::new_v4().to_string()[..8]);
    let now = Utc::now().timestamp_millis();

    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        // Seed session 1 (unmeasured_cli only) for tenant_a
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Unmeasured CLI Session', ?3, 1, ?4, ?4)",
            params![sid_cli, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed cli session");
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text, telemetry_source, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, 1, 1, 'assistant', 'agy_cli', 'agy', 'CLI output', 'unmeasured_cli', ?5)",
            params![Uuid::new_v4().to_string(), ctx.tenant_a, ctx.project_a, sid_cli, now],
        )
        .expect("seed cli turn");

        // Seed session 2 (provider_actual + causal cache miss transitions + unmeasured_cli turn) for tenant_a
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Provider Actual Session', ?3, 2, ?4, ?4)",
            params![sid_actual, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed actual session");

        // Turn 1: anthropic claude-sonnet-4, epoch 1, provider_actual (10k in, 8k cached, 500 out)
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text, provider_opaque_blocks_json,
                token_in, token_out, cache_read_tokens, cache_creation_tokens, telemetry_source, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, 1, 1, 'assistant', 'anthropic', 'claude-sonnet-4', 'T1', '[{\"type\":\"thinking\"}]',
                       10000, 500, 8000, 2000, 'provider_actual', ?5)",
            params![Uuid::new_v4().to_string(), ctx.tenant_a, ctx.project_a, sid_actual, now + 10],
        )
        .expect("seed actual turn 1");

        // Turn 2: foreign provider interleave + missing opaque blocks + epoch bump 1->2
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text, provider_opaque_blocks_json,
                token_in, token_out, cache_read_tokens, cache_creation_tokens, telemetry_source, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, 65, 2, 'assistant', 'openai', 'gpt-4o', 'T2', '[]',
                       10000, 400, 0, 10000, 'provider_actual', ?5)",
            params![Uuid::new_v4().to_string(), ctx.tenant_a, ctx.project_a, sid_actual, now + 20],
        )
        .expect("seed actual turn 2");

        // Turn 3: unmeasured_cli turn that MUST be excluded from FinopsCounterfactual & cacheHitRatio
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text, telemetry_source, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, 66, 2, 'assistant', 'codex_cli', 'codex', 'T3 cli', 'unmeasured_cli', ?5)",
            params![Uuid::new_v4().to_string(), ctx.tenant_a, ctx.project_a, sid_actual, now + 30],
        )
        .expect("seed actual turn 3 unmeasured");

        // Compaction anchor for compaction_boundary cause
        conn.execute(
            "INSERT INTO session_compaction_anchors (
                id, tenant_id, session_id, branch_epoch, compaction_epoch, up_to_seq,
                summary_md, summary_sha256, source_model_id, created_at_ms
             ) VALUES (?1, ?2, ?3, 2, 1, 64, 'Compact summary', 'sha_cmp', 'claude-sonnet-4', ?4)",
            params![
                Uuid::new_v4().to_string(),
                ctx.tenant_a,
                sid_actual,
                now + 15
            ],
        )
        .expect("seed compaction anchor");
    }

    // Record an explicit prefix_drift event in telemetry.sqlite3
    record_cache_miss_event_to_store(
        ctx.tmp.path(),
        &CacheMissEventInput {
            tenant_id: ctx.tenant_a.clone(),
            project_id: ctx.project_a.clone(),
            session_id: sid_actual.clone(),
            turn_seq_no: 12,
            cause: "prefix_drift".into(),
            severity: "medium".into(),
            detail: "System prompt hash mutated".into(),
            lost_cached_tokens: 1500,
            occurred_at_ms: Some(now + 12),
        },
    )
    .expect("record miss event");

    // 1. unmeasured_cli session MUST return cacheHitRatio: null (NEVER misleading 0.0!)
    let (st_cli, body_cli) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid_cli}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_cli, StatusCode::OK, "cli metrics: {body_cli}");
    assert_eq!(body_cli["data"]["telemetrySource"], "unmeasured_cli");
    assert_eq!(body_cli["data"]["providerActualTurns"], 0);
    assert_eq!(body_cli["data"]["unmeasuredCliTurns"], 1);
    assert!(
        body_cli["data"]["cacheHitRatio"].is_null(),
        "unmeasured_cli session must yield cacheHitRatio = null, got: {}",
        body_cli["data"]["cacheHitRatio"]
    );
    assert_eq!(body_cli["data"]["retentionLimit"], 50_000);

    // 2. Cross-tenant isolation -> 404 SESSION_NOT_FOUND across all 3 endpoints
    for uri in [
        format!("/api/v1/harness/session-metrics/{sid_actual}"),
        format!("/api/v1/harness/cache-miss-inspector/{sid_actual}"),
        format!("/api/v1/harness/finops-counterfactual?sessionId={sid_actual}"),
    ] {
        let (st_x, body_x) = send_json(
            &ctx.router,
            Method::GET,
            &uri,
            Some(&ctx.token_b),
            None,
            None,
        )
        .await;
        assert_eq!(
            st_x,
            StatusCode::NOT_FOUND,
            "cross-tenant 404 for {uri}: {body_x}"
        );
        assert_eq!(body_x["error"]["code"], "SESSION_NOT_FOUND");
    }

    // 3. Tenant A session-metrics reflects provider_actual + mixed + token sums + walWriteP95Ms
    let (st_act, body_act) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid_actual}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_act, StatusCode::OK, "actual metrics: {body_act}");
    assert_eq!(body_act["data"]["telemetrySource"], "mixed");
    assert_eq!(body_act["data"]["providerActualTurns"], 2);
    assert_eq!(body_act["data"]["unmeasuredCliTurns"], 1);
    assert_eq!(body_act["data"]["cachedInputTokens"], 8000);
    assert_eq!(body_act["data"]["uncachedInputTokens"], 12000);
    assert_eq!(body_act["data"]["outputTokens"], 900);
    assert_eq!(body_act["data"]["cacheHitRatio"], 0.4);

    // 4. CacheMissInspector returns concrete causal causes
    let (st_miss, body_miss) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/cache-miss-inspector/{sid_actual}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_miss, StatusCode::OK, "cache miss: {body_miss}");
    let causes: Vec<&str> = body_miss["data"]["events"]
        .as_array()
        .expect("events array")
        .iter()
        .filter_map(|ev| ev["cause"].as_str())
        .collect();
    for expected_cause in [
        "prefix_drift",
        "compaction_boundary",
        "recall_rewind_epoch",
        "zone2_turn_overflow",
        "foreign_adapter_interleave",
        "model_switch_missing_opaque_blocks",
    ] {
        assert!(
            causes.contains(&expected_cause),
            "expected cause '{expected_cause}' in inspector events, got: {causes:?}"
        );
    }

    // 5. FinopsCounterfactual excludes unmeasured_cli turns & computes counterfactual savings
    let (st_fin, body_fin) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/finops-counterfactual?sessionId={sid_actual}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_fin, StatusCode::OK, "finops: {body_fin}");
    assert_eq!(body_fin["data"]["sourceNote"], "provider_actual_only");
    assert_eq!(body_fin["data"]["providerActualTurns"], 2);
    assert_eq!(body_fin["data"]["unmeasuredCliTurnsExcluded"], 1);
    assert_eq!(body_fin["data"]["cachedInputTokens"], 8000);
    assert_eq!(body_fin["data"]["uncachedInputTokens"], 12000);
    // Turn 1: 10k in (8k read @ $0.30/1M + 2k cache_create @ 1.25x $3.75/1M = $0.0099)
    // Turn 2: 10k in (0 read + 10k cache_create @ 1.25x $3.75/1M = $0.0375)
    // Combined actual = $0.0474, baseline = $0.0600, savings = $0.0126, reduction = 21.0%
    let actual_usd = body_fin["data"]["actualBilledInputUsd"].as_f64().unwrap();
    let baseline_usd = body_fin["data"]["uncachedBaselineInputUsd"]
        .as_f64()
        .unwrap();
    let savings_usd = body_fin["data"]["estimatedSavingsUsd"].as_f64().unwrap();
    assert!(
        (baseline_usd - 0.06).abs() < 1e-6,
        "baseline={baseline_usd}"
    );
    assert!((actual_usd - 0.0474).abs() < 1e-6, "actual={actual_usd}");
    assert!((savings_usd - 0.0126).abs() < 1e-6, "savings={savings_usd}");
    assert_eq!(body_fin["data"]["costReductionPct"], 21.0);

    // Tenant-wide finops also excludes sid_cli's unmeasured turn (total unmeasured = 2)
    let (st_fin_all, body_fin_all) = send_json(
        &ctx.router,
        Method::GET,
        "/api/v1/harness/finops-counterfactual",
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_fin_all, StatusCode::OK);
    assert_eq!(body_fin_all["data"]["unmeasuredCliTurnsExcluded"], 2);
}

#[cfg(feature = "cloud-control-plane")]
#[tokio::test]
async fn plane2_quantized_outbox_k5_h24_differencing_ttft_and_anti_goodhart_canary_rollback() {
    let ctx = setup_test_ctx();

    // 1. Quantized TelemetryOutbox emits strictly quantized enum bands with ZERO raw prompts/IDs
    let bands = quantize_telemetry_band(12_500, 420, Some(0.84), 1);
    assert_eq!(bands.token_bucket, "8k_32k");
    assert_eq!(bands.latency_band, "100_500ms");
    assert_eq!(bands.cache_hit_decile, "d8_80_89");
    assert_eq!(bands.error_band, "single");

    let sanitized = sanitize_telemetry_outbox_payload(
        "bot_fleet_turn",
        &json!({
            "prompt": "TOP SECRET USER PROMPT /Users/alice/secret",
            "sessionId": "sess-private-999",
            "workspaceRoot": "/Users/alice/project",
            "tokensIn": 12000,
            "tokensOut": 500,
            "latencyMs": 420,
            "cacheHitRatio": 0.84,
            "errorCount": 1
        }),
    );
    let sanitized_str = sanitized.to_string();
    assert!(!sanitized_str.contains("TOP SECRET"));
    assert!(!sanitized_str.contains("sess-private-999"));
    assert!(!sanitized_str.contains("/Users/alice"));
    assert_eq!(sanitized["tokenBucket"], "8k_32k");
    assert_eq!(sanitized["latencyBand"], "100_500ms");
    assert_eq!(sanitized["cacheHitDecile"], "d8_80_89");
    assert_eq!(sanitized["errorBand"], "single");

    let enq = emit_quantized_telemetry_outbox_event(
        ctx.state.registry.pool(),
        &ctx.tenant_a,
        "harness_turn_quantized",
        6_400,
        150,
        Some(0.75),
        0,
    )
    .expect("emit quantized outbox");
    assert!(enq.queued);
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        let stored_json: String = conn
            .query_row(
                "SELECT payload_json FROM telemetry_outbox WHERE id = ?1",
                params![enq.event_id.unwrap()],
                |r| r.get(0),
            )
            .expect("query outbox");
        let v: Value = serde_json::from_str(&stored_json).expect("json");
        assert_eq!(v["tokenBucket"], "1k_8k");
        assert_eq!(v["latencyBand"], "100_500ms");
        assert_eq!(v["cacheHitDecile"], "d7_70_79");
        assert_eq!(v["errorBand"], "none");
    }

    // 2. K-anonymity (k >= 5) on UserLifecycleDto + H24 rolling-window differencing guard
    let mut lifecycle = UserLifecycleDto {
        total_installed_devices: 8,
        new_installs_window: 3, // < 5 -> must suppress
        logged_in_users: 6,
        licensed_users: 2, // < 5 -> must suppress
        dau: 4,            // < 5 -> must suppress
        wau: 8,
        mau: 8,
        stickiness_pct: 50.0,
        retention_d1_pct: 50.0,
        retention_d7_pct: 25.0,
        retention_d30_pct: 10.0,
        plan_breakdown: vec![],
        suppressed: false,
        k_anonymity_violation_count: 0,
    };
    let violations = suppress_user_lifecycle_below_k(&mut lifecycle);
    assert_eq!(violations, 0);
    assert!(lifecycle.suppressed);
    assert_eq!(lifecycle.new_installs_window, 0);
    assert_eq!(lifecycle.licensed_users, 0);
    assert_eq!(lifecycle.dau, 0);
    assert_eq!(lifecycle.k_anonymity_violation_count, 0);

    // H24 differencing attack: h24_total = 12, overlapping cohort sum = 10 -> residual = 2 (< 5)!
    let h24_guard = guard_h24_rolling_window_differencing(12, &[("cohort_a", 5), ("cohort_b", 5)]);
    assert!(h24_guard.suppressed);
    assert_eq!(h24_guard.k_anonymity_violation_count, 0);
    assert_eq!(h24_guard.adjusted_h24_total, 0);
    assert!(h24_guard.adjusted_cohorts.iter().all(|(_, c)| *c == 0));

    // Also test executive analytics endpoint with H24 window where buckets have <5 installs
    let now_ms = Utc::now().timestamp_millis();
    let hour_ms: i64 = 3_600_000;
    let bucket_now = (now_ms / hour_ms) * hour_ms;
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        for i in 0..7 {
            let inst = format!("sha256:2222222222222222222222222222222{i}");
            let b = if i < 5 {
                bucket_now
            } else {
                bucket_now - hour_ms
            };
            conn.execute(
                "INSERT INTO cloud_activity_rollups
                    (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                 VALUES (?1, ?2, 'hour', ?3, 'licensed', 'pro', 'chat_turn', 1, 1, 1000, 1, 0, ?4, '2.0.0', 'cli', ?2)",
                params![format!("h24-r-{i}"), b, inst, 100 + i * 50],
            )
            .unwrap();
        }
    }
    let admin_tok = issue_admin_session_token(&AdminSessionClaims {
        jti: Uuid::new_v4().to_string(),
        subject: "oidc:superadmin-184".into(),
        email: "ops-184@cowok.design".into(),
        role: CloudAdminRole::SuperAdmin,
        mfa_verified: true,
        oidc_provider: "google".into(),
        issued_at: Utc::now().timestamp(),
        expires_at: Utc::now().timestamp() + 3600,
    })
    .expect("admin token");
    let (st_exec, body_exec) = send_json(
        &ctx.router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=24h",
        None,
        Some(("x-admin-session", &admin_tok)),
        None,
    )
    .await;
    assert_eq!(st_exec, StatusCode::OK, "h24 exec: {body_exec}");
    assert_eq!(body_exec["data"]["kAnonymityViolationCount"], 0);
    // H24 had 7 distinct installs, bucket_now had 5, bucket_now-1h had 2 (<5 -> suppressed -> residual = 2 < 5 -> all suppressed!)
    let ts_points = body_exec["data"]["timeSeries"].as_array().unwrap();
    assert!(
        ts_points
            .iter()
            .all(|pt| pt["activeUsers"].as_u64().unwrap() == 0),
        "H24 differencing residual < 5 must suppress overlapping hour slice"
    );
    // F-01: H24 suppression must ALSO suppress activitySummary scalars so totalTransactions / transactionsPerActiveUser cannot leak exact counts
    assert_eq!(body_exec["data"]["activitySummary"]["totalTransactions"], 0);
    assert_eq!(
        body_exec["data"]["activitySummary"]["transactionsPerActiveUser"],
        0.0
    );
    assert_eq!(body_exec["data"]["activitySummary"]["activeSessions"], 0);
    assert_eq!(body_exec["data"]["activitySummary"]["exportsCount"], 0);

    // 3. Exact HDR/bucketed p50 / p95 / p99 TTFT percentiles
    let ttft_samples: Vec<i64> = (1..=100).map(|i| i * 10).collect(); // 10ms .. 1000ms
    let ttft = compute_bucketed_ttft_percentiles(&ttft_samples);
    assert_eq!(ttft.sample_count, 100);
    assert_eq!(ttft.p50_ms, 500);
    assert_eq!(ttft.p95_ms, 950);
    assert_eq!(ttft.p99_ms, 990);
    assert!(body_exec["data"]["activitySummary"]["ttftPercentiles"]["p95Ms"].is_number());

    // 4. Anti-Goodhart Canary A/B Auto-Rollback:
    // Cache hit ratio IMPROVED (0.60 -> 0.88), while paired qcRetryRate degraded (0.04 -> 0.22)!
    let decision = evaluate_canary_auto_rollback(&CanaryAutoRollbackInput {
        cohort_sample_count: 10,
        treatment_cache_hit_ratio: 0.88,
        control_cache_hit_ratio: 0.60,
        treatment_drift_rate: 0.03,
        control_drift_rate: 0.02,
        treatment_qc_retry_rate: 0.22,
        control_qc_retry_rate: 0.04,
        drift_regression_threshold: 0.05,
        qc_retry_regression_threshold: 0.05,
    })
    .expect("eval canary anti-goodhart");
    assert!(
        decision.auto_rollback,
        "Anti-Goodhart must trigger rollback"
    );
    assert!(decision.anti_goodhart_triggered);
    assert!(decision
        .reason
        .as_deref()
        .unwrap_or("")
        .contains("anti_goodhart_rollback"));

    // Seed canary experiment and verify DB atomic rollback + HTTP route
    let (st_up, _) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "canary-18-4-anti-goodhart",
            "treatmentVersion": "v4.1-jit",
            "controlVersion": "v4.0-base",
            "canaryPercent": 25,
            "cohortSampleCount": 12,
            "status": "active"
        })),
    )
    .await;
    assert_eq!(st_up, StatusCode::OK);

    let (status_after, db_decision) = evaluate_canary_auto_rollback_db(
        ctx.state.registry.pool(),
        "canary-18-4-anti-goodhart",
        &CanaryAutoRollbackInput {
            cohort_sample_count: 12,
            treatment_cache_hit_ratio: 0.90,
            control_cache_hit_ratio: 0.65,
            treatment_drift_rate: 0.14,
            control_drift_rate: 0.02,
            treatment_qc_retry_rate: 0.05,
            control_qc_retry_rate: 0.04,
            drift_regression_threshold: 0.05,
            qc_retry_regression_threshold: 0.05,
        },
    )
    .expect("db canary rollback");
    assert_eq!(status_after, "rolled_back");
    assert!(db_decision.auto_rollback);
    assert!(db_decision.anti_goodhart_triggered);

    let (st_ev, body_ev) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "canary-18-4-anti-goodhart",
            "action": "evaluate",
            "treatmentCacheHitRatio": 0.91,
            "controlCacheHitRatio": 0.62,
            "treatmentDriftRate": 0.02,
            "controlDriftRate": 0.02,
            "treatmentQcRetryRate": 0.25,
            "controlQcRetryRate": 0.05,
            "regressionThreshold": 0.05,
            "qcRetryRegressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(st_ev, StatusCode::OK, "canary eval http: {body_ev}");
    assert_eq!(body_ev["data"]["outcomeStatus"], "rolled_back");
    assert_eq!(body_ev["data"]["experiment"]["canaryPercent"], 0);
}

#[tokio::test]
async fn stage3_fix_session_metrics_empty_null_rewind_exclusion_single_source_and_cache_creation_125x(
) {
    let ctx = setup_test_ctx();
    let now = Utc::now().timestamp_millis();
    let sid_empty = format!("sess-empty-{}", &Uuid::new_v4().to_string()[..8]);
    let sid_rewind = format!("sess-rewind-{}", &Uuid::new_v4().to_string()[..8]);
    let sid_write_only = format!("sess-write-{}", &Uuid::new_v4().to_string()[..8]);

    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        // 1. Empty session with a 0-turn provider_actual diagnostic row -> MUST return cacheHitRatio: null
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Empty Session', ?3, 1, ?4, ?4)",
            params![sid_empty, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed empty session");
        conn.execute(
            "INSERT INTO harness_session_diagnostics (
                session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe,
                telemetry_schema_version, telemetry_source,
                provider_input_tokens, provider_output_tokens,
                provider_cache_read_tokens, provider_cache_creation_tokens,
                recall_count, stall_breaker_count, updated_at
             ) VALUES (?1, ?2, ?3, 'byok:claude', 'anthropic', 'TWO_BREAKPOINT_JIT',
                       0, 0, 0, 0, 0, 0, 0, 0, 2, 'provider_actual', 0, 0, 0, 0, 0, 0, ?4)",
            params![sid_empty, ctx.tenant_a, ctx.project_a, now],
        )
        .expect("seed empty diag");

        // 2. Rewind session (active_branch_epoch = 1):
        //    - Active turn (epoch 1, provider_actual): 2000 in, 1000 cached, 200 out
        //    - Active estimated turn (epoch 1, estimated): excluded in FinOps
        //    - Superseded turn (epoch 1, superseded_at_ms IS NOT NULL, provider_actual): 50_000 in -> MUST BE EXCLUDED!
        //    - Future branch_epoch turn (epoch 2 > active 1, provider_actual): 60_000 in -> MUST BE EXCLUDED!
        //    - Inflated harness_session_diagnostics row (999_999 in) -> MUST NOT be .max()-mixed!
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Rewind Session', ?3, 1, ?4, ?4)",
            params![sid_rewind, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed rewind session");
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text,
                token_in, token_out, cache_read_tokens, cache_creation_tokens,
                telemetry_source, created_at_ms
             ) VALUES
                (?1, ?2, ?3, ?4, 1, 1, 'assistant', 'anthropic', 'claude-sonnet-4', 'active', 2000, 200, 1000, 0, 'provider_actual', ?5),
                (?6, ?2, ?3, ?4, 2, 1, 'assistant', 'local', 'est', 'estimated turn', 500, 50, 0, 0, 'estimated', ?5),
                (?7, ?2, ?3, ?4, 3, 2, 'assistant', 'anthropic', 'claude-sonnet-4', 'future epoch', 60000, 600, 55000, 0, 'provider_actual', ?5)",
            params![
                Uuid::new_v4().to_string(),
                ctx.tenant_a,
                ctx.project_a,
                sid_rewind,
                now,
                Uuid::new_v4().to_string(),
                Uuid::new_v4().to_string(),
            ],
        )
        .expect("seed active+future turns");
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch, superseded_at_ms,
                role, provider_id, model_id, content_text,
                token_in, token_out, cache_read_tokens, cache_creation_tokens,
                telemetry_source, created_at_ms
             ) VALUES
                (?1, ?2, ?3, ?4, 4, 1, ?5, 'assistant', 'anthropic', 'claude-sonnet-4', 'superseded actual', 50000, 500, 40000, 0, 'provider_actual', ?5),
                (?6, ?2, ?3, ?4, 5, 1, ?5, 'assistant', 'agy_cli', 'agy', 'superseded cli', 0, 0, 0, 0, 'unmeasured_cli', ?5)",
            params![
                Uuid::new_v4().to_string(),
                ctx.tenant_a,
                ctx.project_a,
                sid_rewind,
                now,
                Uuid::new_v4().to_string(),
            ],
        )
        .expect("seed superseded turns");
        conn.execute(
            "INSERT INTO harness_session_diagnostics (
                session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe,
                telemetry_schema_version, telemetry_source,
                provider_input_tokens, provider_output_tokens,
                provider_cache_read_tokens, provider_cache_creation_tokens,
                recall_count, stall_breaker_count, updated_at
             ) VALUES (?1, ?2, ?3, 'byok:claude', 'anthropic', 'TWO_BREAKPOINT_JIT',
                       5, 0, 0, 0, 0, 0, 9900, 0, 2, 'provider_actual', 999999, 88888, 990000, 0, 1, 0, ?4)",
            params![sid_rewind, ctx.tenant_a, ctx.project_a, now],
        )
        .expect("seed inflated diag");

        // 3. Cache-write-only session to verify exact 1.25x surcharge on cache_creation_tokens
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Cache Write Only', ?3, 1, ?4, ?4)",
            params![sid_write_only, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed write-only session");
        conn.execute(
            "INSERT INTO session_turns (
                id, tenant_id, project_id, session_id, seq_no, branch_epoch,
                role, provider_id, model_id, content_text,
                token_in, token_out, cache_read_tokens, cache_creation_tokens,
                telemetry_source, created_at_ms
             ) VALUES (?1, ?2, ?3, ?4, 1, 1, 'assistant', 'anthropic', 'claude-sonnet-4', 'write',
                       10000, 100, 0, 10000, 'provider_actual', ?5)",
            params![
                Uuid::new_v4().to_string(),
                ctx.tenant_a,
                ctx.project_a,
                sid_write_only,
                now
            ],
        )
        .expect("seed write-only turn");
    }

    // Verify empty session -> cacheHitRatio is null, providerActualTurns == 0
    let (st_emp, body_emp) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid_empty}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_emp, StatusCode::OK, "empty metrics: {body_emp}");
    assert_eq!(body_emp["data"]["providerActualTurns"], 0);
    assert_eq!(body_emp["data"]["telemetrySource"], "unmeasured_cli");
    assert!(
        body_emp["data"]["cacheHitRatio"].is_null(),
        "empty session must return cacheHitRatio = null, got: {}",
        body_emp["data"]["cacheHitRatio"]
    );

    // Verify rewind session excludes superseded & future-epoch turns AND uses session_turns as sole token source
    let (st_rew, body_rew) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid_rewind}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_rew, StatusCode::OK, "rewind metrics: {body_rew}");
    assert_eq!(body_rew["data"]["activeTurns"], 2);
    assert_eq!(body_rew["data"]["supersededTurns"], 2);
    assert_eq!(body_rew["data"]["providerActualTurns"], 1);
    assert_eq!(body_rew["data"]["unmeasuredCliTurns"], 0);
    assert_eq!(body_rew["data"]["telemetrySource"], "mixed");
    assert_eq!(body_rew["data"]["providerInputTokens"], 2000);
    assert_eq!(body_rew["data"]["providerOutputTokens"], 200);
    assert_eq!(body_rew["data"]["cachedInputTokens"], 1000);
    assert_eq!(body_rew["data"]["uncachedInputTokens"], 1000);
    assert_eq!(body_rew["data"]["cacheHitRatio"], 0.5);

    // Verify FinOps excludes superseded & future-epoch turns and counts 'estimated' in unmeasuredCliTurnsExcluded
    let (st_fin_rew, body_fin_rew) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/finops-counterfactual?sessionId={sid_rewind}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st_fin_rew, StatusCode::OK, "finops rewind: {body_fin_rew}");
    assert_eq!(body_fin_rew["data"]["providerActualTurns"], 1);
    assert_eq!(body_fin_rew["data"]["unmeasuredCliTurnsExcluded"], 1);
    assert_eq!(body_fin_rew["data"]["cachedInputTokens"], 1000);
    assert_eq!(body_fin_rew["data"]["uncachedInputTokens"], 1000);

    // Verify cache_creation_tokens 1.25x surcharge ($3.75/1M vs $3.00/1M baseline)
    let (st_fin_wr, body_fin_wr) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/finops-counterfactual?sessionId={sid_write_only}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(
        st_fin_wr,
        StatusCode::OK,
        "finops write-only: {body_fin_wr}"
    );
    let wr_actual = body_fin_wr["data"]["actualBilledInputUsd"]
        .as_f64()
        .unwrap();
    let wr_base = body_fin_wr["data"]["uncachedBaselineInputUsd"]
        .as_f64()
        .unwrap();
    assert!((wr_base - 0.03).abs() < 1e-6, "wr_base={wr_base}");
    assert!((wr_actual - 0.0375).abs() < 1e-6, "wr_actual={wr_actual}");
    assert_eq!(body_fin_wr["data"]["estimatedSavingsUsd"], 0.0);
    assert_eq!(body_fin_wr["data"]["costReductionPct"], 0.0);
}

#[tokio::test]
async fn stage3_fix_legacy_visual_qc_cache_bp_stays_unmeasured_cli_and_bounded_mirror_matches() {
    let ctx = setup_test_ctx();
    let now = Utc::now().timestamp_millis();
    let sid_vqc = format!("sess-vqc-{}", &Uuid::new_v4().to_string()[..8]);
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO chat_sessions (id, project_id, title, tenant_id, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, 'Visual QC Local Session', ?3, 1, ?4, ?4)",
            params![sid_vqc, ctx.project_a, ctx.tenant_a, now],
        )
        .expect("seed vqc session");
    }

    // Legacy caller (v2_extra = None) with cache_hit_ratio_bp = 10_000 (like visual_qc.rs)
    record_harness_usage_events_v2_nonblocking(
        ctx.state.registry.pool(),
        vec![HarnessUsageEventInput {
            tenant_id: ctx.tenant_a.clone(),
            project_id: ctx.project_a.clone(),
            session_id: sid_vqc.clone(),
            stage_name: "VISUAL_QC".into(),
            entity_kind: "tool".into(),
            entity_id: "visual_qc_local".into(),
            visibility_bucket: "official_catalog".into(),
            jit_hit_kind: "first_try_hit".into(),
            applied_to_output: 1,
            tokens_in: 0,
            tokens_out: 0,
            cached_tokens: 0,
            latency_ms: 15,
        }],
        Some(HarnessSessionDiagDelta {
            session_id: sid_vqc.clone(),
            tenant_id: ctx.tenant_a.clone(),
            project_id: ctx.project_a.clone(),
            adapter_kind: "local_qc".into(),
            model_family: "none".into(),
            decision_tier_used: "LOCAL_QC".into(),
            delta_turns: 1,
            delta_drift_turns: 0,
            delta_drift_steps: 0,
            delta_groping_count: 0,
            delta_user_correction_turns: 0,
            delta_qc_retry_count: 0,
            cache_hit_ratio_bp: 10_000,
            is_stateless_cli_probe: false,
        }),
        None,
    );
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;

    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        let (src, bp): (String, i64) = conn
            .query_row(
                "SELECT telemetry_source, cache_hit_ratio_bp
                 FROM harness_session_diagnostics
                 WHERE tenant_id = ?1 AND session_id = ?2",
                params![ctx.tenant_a, sid_vqc],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("query vqc diag");
        assert_eq!(
            src, "unmeasured_cli",
            "legacy caller must stay unmeasured_cli"
        );
        assert_eq!(bp, 0, "legacy caller must not pollute cache_hit_ratio_bp");
    }

    let (st, body) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid_vqc}"),
        Some(&ctx.token_a),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "vqc metrics: {body}");
    assert_eq!(body["data"]["telemetrySource"], "unmeasured_cli");
    assert_eq!(body["data"]["providerActualTurns"], 0);
    assert!(
        body["data"]["cacheHitRatio"].is_null(),
        "local visual_qc cache_hit_ratio_bp must NOT produce non-null cacheHitRatio"
    );
}

#[test]
fn stage3_fix_telemetry_store_periodic_30d_ttl_prune_and_cached_symlink_recheck() {
    let tmp = TempDir::new().expect("tempdir");
    let store = TelemetryStore::open(tmp.path()).expect("open store");
    let now_ms = Utc::now().timestamp_millis();

    // First write establishes the initial TTL prune watermark; then seed an expired 35-day row
    store
        .record_event(&TelemetryStoreEventInput {
            tenant_id: "t-ttl".into(),
            project_id: "p-ttl".into(),
            session_id: "s-ttl".into(),
            stage_name: "BOT_FLEET".into(),
            entity_kind: "skill".into(),
            entity_id: "fresh-1".into(),
            visibility_bucket: "official_catalog".into(),
            jit_hit_kind: "first_try_hit".into(),
            applied_to_output: 1,
            tokens_in: 10,
            tokens_out: 10,
            cached_tokens: 0,
            latency_ms: 5,
            telemetry_source: "unmeasured_cli".into(),
            model_id: None,
            created_at_ms: Some(now_ms),
        })
        .expect("fresh 1");
    store
        .record_event(&TelemetryStoreEventInput {
            tenant_id: "t-ttl".into(),
            project_id: "p-ttl".into(),
            session_id: "s-ttl".into(),
            stage_name: "BOT_FLEET".into(),
            entity_kind: "skill".into(),
            entity_id: "expired-old".into(),
            visibility_bucket: "official_catalog".into(),
            jit_hit_kind: "injected_unused".into(),
            applied_to_output: 0,
            tokens_in: 10,
            tokens_out: 10,
            cached_tokens: 0,
            latency_ms: 5,
            telemetry_source: "unmeasured_cli".into(),
            model_id: None,
            created_at_ms: Some(now_ms - 35 * 86_400_000),
        })
        .expect("expired old");
    assert_eq!(
        store.retention_count().expect("count before periodic ttl"),
        2
    );

    // Advance past periodic TTL prune interval (even with only 2 rows << MAX_TELEMETRY_ROWS)
    store.set_last_ttl_prune_ms(1);
    store
        .record_event(&TelemetryStoreEventInput {
            tenant_id: "t-ttl".into(),
            project_id: "p-ttl".into(),
            session_id: "s-ttl".into(),
            stage_name: "BOT_FLEET".into(),
            entity_kind: "skill".into(),
            entity_id: "fresh-2".into(),
            visibility_bucket: "official_catalog".into(),
            jit_hit_kind: "first_try_hit".into(),
            applied_to_output: 1,
            tokens_in: 10,
            tokens_out: 10,
            cached_tokens: 0,
            latency_ms: 5,
            telemetry_source: "unmeasured_cli".into(),
            model_id: None,
            created_at_ms: Some(now_ms + 1000),
        })
        .expect("fresh 2 triggers periodic ttl prune");
    assert_eq!(
        store.retention_count().expect("count after periodic ttl"),
        2,
        "periodic 30-day TTL pruning must delete expired rows even when count << MAX_TELEMETRY_ROWS"
    );

    // Cached TelemetryStore symlink recheck: swap existing db_path for symlink after open
    #[cfg(unix)]
    {
        let db_path = store.db_path().to_path_buf();
        let outside = tmp.path().join("outside-target.sqlite3");
        std::fs::write(&outside, b"outside").expect("write outside");
        std::fs::remove_file(&db_path).expect("remove real db");
        std::os::unix::fs::symlink(&outside, &db_path).expect("swap with symlink");
        let err = TelemetryStore::open(tmp.path())
            .err()
            .expect("cached TelemetryStore::open must recheck and reject swapped symlink");
        assert!(
            err.contains("O_NOFOLLOW") || err.contains("SYMLINK"),
            "expected symlink rejection, got: {err}"
        );
    }
}

#[cfg(feature = "cloud-control-plane")]
#[tokio::test]
async fn stage3_fix_plane2_k5_ratio_masking_h24_dau_guard_ttft_k5_and_canary_hardening() {
    let ctx = setup_test_ctx();
    let admin_tok = issue_admin_session_token(&AdminSessionClaims {
        jti: Uuid::new_v4().to_string(),
        subject: "oidc:superadmin-184-s3".into(),
        email: "ops-184-s3@cowok.design".into(),
        role: CloudAdminRole::SuperAdmin,
        mfa_verified: true,
        oidc_provider: "google".into(),
        issued_at: Utc::now().timestamp(),
        expires_at: Utc::now().timestamp() + 3600,
    })
    .expect("admin token");

    // 1. suppress_user_lifecycle_below_k masks stickiness_pct when dau/mau < 5 AND retention when total < 5
    let mut lc_small = UserLifecycleDto {
        total_installed_devices: 3,
        new_installs_window: 3,
        logged_in_users: 2,
        licensed_users: 1,
        dau: 2,
        wau: 3,
        mau: 3,
        stickiness_pct: 66.7,
        retention_d1_pct: 50.0,
        retention_d7_pct: 33.3,
        retention_d30_pct: 25.0,
        plan_breakdown: vec![],
        suppressed: false,
        k_anonymity_violation_count: 0,
    };
    assert_eq!(suppress_user_lifecycle_below_k(&mut lc_small), 0);
    assert!(lc_small.suppressed);
    assert_eq!(lc_small.total_installed_devices, 0);
    assert_eq!(lc_small.dau, 0);
    assert_eq!(lc_small.mau, 0);
    assert_eq!(lc_small.stickiness_pct, 0.0);
    assert_eq!(lc_small.retention_d1_pct, 0.0);
    assert_eq!(lc_small.retention_d7_pct, 0.0);
    assert_eq!(lc_small.retention_d30_pct, 0.0);

    // 2. TTFT percentile k < 5 suppression (4 samples -> all zero; 5 samples -> exact ceiling rank)
    let ttft_small = compute_bucketed_ttft_percentiles(&[100, 200, 300, 400]);
    assert_eq!(ttft_small.sample_count, 0);
    assert_eq!(ttft_small.p50_ms, 0);
    assert_eq!(ttft_small.p95_ms, 0);
    assert_eq!(ttft_small.p99_ms, 0);
    assert!(ttft_small.buckets.iter().all(|b| b.count == 0));

    let ttft_five = compute_bucketed_ttft_percentiles(&[100, 200, 300, 400, 500]);
    assert_eq!(ttft_five.sample_count, 5);
    assert_eq!(ttft_five.p95_ms, 500);

    // 3. Executive analytics H24:
    //    - 5 installs in bucket_now (rollups)
    //    - 1 install in bucket_now - 1h (rollups, <5 -> suppressed WITH zeroed transactions/aiTurns/activeMinutes/errorRatePct!)
    //    - 1 distinct install in bucket_now - 2h (cloud_telemetry_events -> folded into h24_distinct = 7, residual = 2 < 5!)
    //    - userLifecycle.dau MUST be suppressed to 0 (and stickinessPct == 0.0) so attacker cannot difference dau against H24 buckets!
    let now_ms = Utc::now().timestamp_millis();
    let hour_ms: i64 = 3_600_000;
    let bucket_now = now_ms.div_euclid(hour_ms) * hour_ms;
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        for i in 0..5 {
            let inst = format!("sha256:3333333333333333333333333333333{i}");
            conn.execute(
                "INSERT INTO cloud_activity_rollups
                    (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
                 VALUES (?1, ?2, 'hour', ?3, 'licensed', 'pro', 'chat_turn', 10, 20, 120000, 2, 1, ?4, '2.0.0', 'cli', ?2)",
                params![format!("s3-h24-ok-{i}"), bucket_now, inst, 100 + i * 50],
            )
            .unwrap();
        }
        // Single-install bucket (< 5) with high transactions/turns/errors -> side columns MUST be zeroed!
        conn.execute(
            "INSERT INTO cloud_activity_rollups
                (id, bucket_start_ms, granularity, install_id, auth_state, plan_tier, transaction_type, transactions_count, turns_count, active_duration_ms, sessions_count, error_count, p95_latency_ms, app_version, host_client, created_at)
             VALUES ('s3-h24-small', ?1, 'hour', 'sha256:44444444444444444444444444444440', 'licensed', 'pro', 'chat_turn', 77, 99, 600000, 3, 5, 450, '2.0.0', 'cli', ?1)",
            params![bucket_now - hour_ms],
        )
        .unwrap();
        // Distinct install ONLY in cloud_telemetry_events in bucket_now - 2h
        conn.execute(
            "INSERT INTO cloud_telemetry_events
                (id, install_id, event_name, funnel_stage, channel, host_client, app_version, properties_json, occurred_at)
             VALUES ('s3-ev-1', 'sha256:55555555555555555555555555555550', 'app_opened', 'day_0', 'cli', 'standalone', '2.0.0', '{}', ?1)",
            params![bucket_now - 2 * hour_ms],
        )
        .unwrap();
    }

    let (st_h24, body_h24) = send_json(
        &ctx.router,
        Method::GET,
        "/api/v1/superadmin/analytics/executive?window=24h",
        None,
        Some(("x-admin-session", &admin_tok)),
        None,
    )
    .await;
    assert_eq!(st_h24, StatusCode::OK, "h24: {body_h24}");
    assert_eq!(body_h24["data"]["kAnonymityViolationCount"], 0);
    assert_eq!(
        body_h24["data"]["userLifecycle"]["dau"], 0,
        "H24 differencing guard must apply adjusted_h24_total=0 back onto userLifecycle.dau"
    );
    assert_eq!(body_h24["data"]["userLifecycle"]["stickinessPct"], 0.0);
    assert_eq!(body_h24["data"]["userLifecycle"]["suppressed"], true);
    let pts = body_h24["data"]["timeSeries"].as_array().unwrap();
    for pt in pts {
        assert_eq!(pt["activeUsers"], 0);
        assert_eq!(
            pt["transactions"], 0,
            "suppressed H24 bucket must zero transactions: {pt}"
        );
        assert_eq!(pt["aiTurns"], 0);
        assert_eq!(pt["activeMinutes"], 0.0);
        assert_eq!(pt["errorRatePct"], 0.0);
    }

    // 4. Canary A/B hardening:
    //    (a) DB cohort_sample_count < 5 is authoritative even if caller passes cohort_sample_count = 999
    let (st_up, _) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "canary-s3-small-k",
            "treatmentVersion": "v5.1",
            "controlVersion": "v5.0",
            "canaryPercent": 15,
            "cohortSampleCount": 3,
            "status": "active"
        })),
    )
    .await;
    assert_eq!(st_up, StatusCode::OK);

    let (st_small_k, dec_small_k) = evaluate_canary_auto_rollback_db(
        ctx.state.registry.pool(),
        "canary-s3-small-k",
        &CanaryAutoRollbackInput {
            cohort_sample_count: 999, // forged caller count MUST be ignored!
            treatment_cache_hit_ratio: 0.95,
            control_cache_hit_ratio: 0.60,
            treatment_drift_rate: 0.45,
            control_drift_rate: 0.02,
            treatment_qc_retry_rate: 0.40,
            control_qc_retry_rate: 0.02,
            drift_regression_threshold: 0.05,
            qc_retry_regression_threshold: 0.05,
        },
    )
    .expect("small k eval");
    assert_eq!(
        st_small_k, "active",
        "db cohort_sample_count=3 < 5 must block rollback"
    );
    assert!(!dec_small_k.auto_rollback);

    //    (b) Invalid float input in evaluate_canary_auto_rollback_db fails BEFORE tx with VALIDATION_ERROR
    let err_nan = evaluate_canary_auto_rollback_db(
        ctx.state.registry.pool(),
        "canary-s3-small-k",
        &CanaryAutoRollbackInput {
            cohort_sample_count: 10,
            treatment_cache_hit_ratio: f64::NAN,
            control_cache_hit_ratio: 0.5,
            treatment_drift_rate: 0.1,
            control_drift_rate: 0.05,
            treatment_qc_retry_rate: 0.1,
            control_qc_retry_rate: 0.05,
            drift_regression_threshold: 0.05,
            qc_retry_regression_threshold: 0.05,
        },
    )
    .expect_err("NaN must fail validation before tx");
    assert!(err_nan.contains("VALIDATION_ERROR"), "err={err_nan}");

    //    (c) Global cross-tenant diagnostics MUST NOT poison canary evaluate, and missing/unpaired metrics -> 422 INVALID_REQUEST
    let (st_up2, _) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp-iso",
            "treatmentVersion": "v5.1",
            "controlVersion": "v5.0",
            "canaryPercent": 20,
            "cohortSampleCount": 10,
            "status": "active"
        })),
    )
    .await;
    assert_eq!(st_up2, StatusCode::OK);
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO harness_session_diagnostics (
                session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe, updated_at
             ) VALUES ('unrelated-tenant-sess', 'tenant-other', 'proj-other', 'chat', 'claude', 'OTHER',
                       10, 10, 10, 0, 0, 0, 0, 0, ?1)",
            params![now_ms],
        )
        .expect("seed unrelated global diagnostics");
    }

    // Missing controlDriftRate -> 422 INVALID_REQUEST
    let (st_no_ctrl, body_no_ctrl) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp-iso",
            "action": "evaluate",
            "treatmentDriftRate": 0.25,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_no_ctrl,
        StatusCode::UNPROCESSABLE_ENTITY,
        "no ctrl: {body_no_ctrl}"
    );
    assert_eq!(body_no_ctrl["error"]["code"], "INVALID_REQUEST");

    // Unpaired cacheHitRatio -> 422 INVALID_REQUEST
    let (st_unpaired_cache, body_unpaired_cache) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp-iso",
            "action": "evaluate",
            "treatmentDriftRate": 0.25,
            "controlDriftRate": 0.05,
            "treatmentCacheHitRatio": 0.90,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_unpaired_cache,
        StatusCode::UNPROCESSABLE_ENTITY,
        "unpaired cache: {body_unpaired_cache}"
    );
    assert_eq!(body_unpaired_cache["error"]["code"], "INVALID_REQUEST");

    // Omitting treatmentDriftRate when only unrelated tenant diagnostics exist -> 422 INVALID_REQUEST (no global poisoning!)
    let (st_no_scoped, body_no_scoped) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp-iso",
            "action": "evaluate",
            "controlDriftRate": 0.05,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_no_scoped,
        StatusCode::UNPROCESSABLE_ENTITY,
        "global drift must not poison experiment: {body_no_scoped}"
    );
    assert_eq!(body_no_scoped["error"]["code"], "INVALID_REQUEST");

    //    (d) F-03: SQLite LIKE wildcard '_' in experimentKey must NOT match unrelated sessions, and explicit tenantId scopes server drift
    let (st_up_wild, _) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp_1",
            "tenantId": ctx.tenant_a,
            "treatmentVersion": "v6.1",
            "controlVersion": "v6.0",
            "canaryPercent": 25,
            "cohortSampleCount": 10,
            "status": "active"
        })),
    )
    .await;
    assert_eq!(st_up_wild, StatusCode::OK);
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        // Seed 5 sessions with prefix "expX1:" (which LIKE 'exp_1:%' would match!) -> MUST NOT match "exp_1"
        for i in 1..=5 {
            conn.execute(
                "INSERT INTO harness_session_diagnostics (
                    session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                    total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                    qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe, updated_at
                 ) VALUES (?1, ?2, ?3, 'chat', 'claude', 'OTHER', 10, 8, 8, 0, 0, 0, 0, 0, ?4)",
                params![format!("expX1:sess-{i}"), ctx.tenant_a, ctx.project_a, now_ms],
            )
            .expect("seed wildcard lookalike diagnostics");
        }
    }
    let (st_wild_eval, body_wild_eval) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp_1",
            "action": "evaluate",
            "controlDriftRate": 0.05,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_wild_eval,
        StatusCode::UNPROCESSABLE_ENTITY,
        "underscore in experimentKey must not match expX1: sessions: {body_wild_eval}"
    );

    //    (e) F-02: Even when cohortSampleCount=10, if only 2 scoped sessions exist (< k=5), server-side drift MUST NOT auto-rollback!
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        for i in 1..=2 {
            conn.execute(
                "INSERT INTO harness_session_diagnostics (
                    session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                    total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                    qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe, updated_at
                 ) VALUES (?1, ?2, ?3, 'chat', 'claude', 'exp_1', 10, 9, 9, 0, 0, 0, 0, 0, ?4)",
                params![format!("exp_1:sess-{i}"), ctx.tenant_a, ctx.project_a, now_ms],
            )
            .expect("seed 2 scoped sessions");
        }
    }
    let (st_small_scoped, body_small_scoped) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp_1",
            "action": "evaluate",
            "controlDriftRate": 0.05,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_small_scoped,
        StatusCode::OK,
        "small scoped eval: {body_small_scoped}"
    );
    assert_eq!(
        body_small_scoped["data"]["outcomeStatus"], "active",
        "only 2 scoped sessions (< 5) must NOT trigger auto-rollback even with cohortSampleCount=10"
    );

    // Seed 3 more scoped sessions (total = 5 >= k) -> NOW server-side drift legitimately triggers auto-rollback!
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        for i in 3..=5 {
            conn.execute(
                "INSERT INTO harness_session_diagnostics (
                    session_id, tenant_id, project_id, adapter_kind, model_family, decision_tier_used,
                    total_turns, drift_turns, drift_steps, groping_count, user_correction_turns,
                    qc_retry_count, cache_hit_ratio_bp, is_stateless_cli_probe, updated_at
                 ) VALUES (?1, ?2, ?3, 'chat', 'claude', 'exp_1', 10, 9, 9, 0, 0, 0, 0, 0, ?4)",
                params![format!("exp_1:sess-{i}"), ctx.tenant_a, ctx.project_a, now_ms],
            )
            .expect("seed 3 more scoped sessions");
        }
    }
    let (st_full_scoped, body_full_scoped) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
        None,
        Some(("x-admin-session", &admin_tok)),
        Some(json!({
            "experimentKey": "exp_1",
            "action": "evaluate",
            "controlDriftRate": 0.05,
            "regressionThreshold": 0.05
        })),
    )
    .await;
    assert_eq!(
        st_full_scoped,
        StatusCode::OK,
        "full scoped eval: {body_full_scoped}"
    );
    assert_eq!(
        body_full_scoped["data"]["outcomeStatus"], "rolled_back",
        "5 scoped sessions (>= k=5) with 0.90 drift vs 0.05 control must auto-rollback"
    );
    assert_eq!(body_full_scoped["data"]["experiment"]["canaryPercent"], 0);
}
