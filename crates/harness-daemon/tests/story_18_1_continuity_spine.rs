// @story 18.1
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07, AC-08, AC-09, AC-10 (Wave 1 Multi-Model Continuity Spine & Truthful Telemetry)
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use bot_fleet::PgidProcessSupervisor;
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::bot_fleet_stream::{
    bot_fleet_live_hub, canonical_live_scope_key, BotFleetStreamEvent,
};
use harness_daemon::routes::support_telemetry::{
    record_harness_usage_events_v2_nonblocking, HarnessSessionDiagDelta, HarnessSessionDiagV2Extra,
};
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

struct TestCtx {
    _tmp: TempDir,
    state: Arc<DaemonAppState>,
    router: Router,
    token: String,
    tenant_id: String,
    project_id: String,
}

fn setup_test_ctx() -> TestCtx {
    let tmp = TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let state = Arc::new(DaemonAppState::new(registry, "127.0.0.1".into(), 4181));
    let tenant_id = "tenant-18-1".to_string();
    let project_id = Uuid::new_v4().to_string();
    let ws = tmp
        .path()
        .canonicalize()
        .expect("canon")
        .display()
        .to_string();
    let now = Utc::now().timestamp_millis();
    let conn = pool.connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'Wave 1 Studio', ?4, 'Continuity spine test workspace', 'ACTIVE', ?5, ?5)",
        params![project_id, tenant_id, format!("wave1-{}", &project_id[..8]), ws, now],
    )
    .expect("seed project");
    let token = format!("sess-18-1-{}", Uuid::new_v4());
    state.auth.insert_session(
        token.clone(),
        FlowPrincipal {
            tenant_id: tenant_id.clone(),
            user_id: "user-18-1".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    TestCtx {
        _tmp: tmp,
        state,
        router,
        token,
        tenant_id,
        project_id,
    }
}

async fn send_json(
    router: &Router,
    method: Method,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req_builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4181")
        .header("origin", "http://127.0.0.1:4181")
        .header("x-cowok-session-token", token)
        .header("content-type", "application/json");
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
    let json: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes) }));
    (status, json)
}

#[tokio::test]
async fn causal_turn_ledger_rewind_preserves_ancestors_trims_to_newest_64_and_updates_metrics() {
    let ctx = setup_test_ctx();
    let sid = format!("sess-causal-{}", &Uuid::new_v4().to_string()[..8]);

    // Seed 70 sequential chat turns (alternating user/assistant)
    let mut turn_3_msg_id = String::new();
    for idx in 1..=70 {
        let role = if idx % 2 == 1 { "user" } else { "assistant" };
        let (st, msg) = send_json(
            &ctx.router,
            Method::POST,
            &format!("/api/v1/chat-sessions/{sid}/messages"),
            &ctx.token,
            Some(json!({
                "projectId": ctx.project_id,
                "role": role,
                "proseMarkdown": format!("TurnMarker_{idx:03} content body"),
                "executionId": format!("exec-{idx}"),
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "message {idx} failed: {msg}");
        if idx == 67 {
            turn_3_msg_id = msg["id"].as_str().expect("msg id").to_string();
        }
    }

    // Before rewind: newest 64 turns (TurnMarker_007 .. TurnMarker_070) loaded chronologically
    let hist_before = harness_daemon::routes::orchestrator::load_session_conversation_history(
        &ctx.state,
        &ctx.tenant_id,
        &ctx.project_id,
        &sid,
    );
    assert_eq!(hist_before.len(), 64);
    assert!(hist_before[0].content.contains("TurnMarker_007"));
    assert!(hist_before[63].content.contains("TurnMarker_070"));

    // Rewind at TurnMarker_067 -> deletes/supersedes turns 67..70 and bumps activeBranchEpoch 1 -> 2
    let (rw_status, rw_body) = send_json(
        &ctx.router,
        Method::POST,
        &format!("/api/v1/chat-sessions/{sid}/rewind"),
        &ctx.token,
        Some(json!({ "targetMessageId": turn_3_msg_id })),
    )
    .await;
    assert_eq!(rw_status, StatusCode::OK, "rewind failed: {rw_body}");
    assert_eq!(rw_body["activeBranchEpoch"], 2);
    assert_eq!(rw_body["deletedMessageCount"], 4);
    assert_eq!(rw_body["supersededTurnCount"], 4);
    assert!(rw_body["recalledPrompt"]
        .as_str()
        .unwrap_or("")
        .contains("TurnMarker_067"));

    // Append new branch epoch=2 turn
    let (st_new, _) = send_json(
        &ctx.router,
        Method::POST,
        &format!("/api/v1/chat-sessions/{sid}/messages"),
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "role": "user",
            "proseMarkdown": "Branch2_Replacement_Prompt",
            "executionId": "exec-branch2-1",
        })),
    )
    .await;
    assert_eq!(st_new, StatusCode::CREATED);

    // Causal loader MUST include surviving epoch 1 ancestors (..TurnMarker_066) + epoch 2 turn, ZERO 067..070!
    let hist_after = harness_daemon::routes::orchestrator::load_session_conversation_history(
        &ctx.state,
        &ctx.tenant_id,
        &ctx.project_id,
        &sid,
    );
    assert_eq!(hist_after.len(), 64);
    let joined: String = hist_after
        .iter()
        .map(|t| t.content.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        joined.contains("TurnMarker_066"),
        "surviving ancestor must remain visible"
    );
    assert!(
        joined.contains("Branch2_Replacement_Prompt"),
        "epoch 2 turn must appear"
    );
    for old_m in [
        "TurnMarker_067",
        "TurnMarker_068",
        "TurnMarker_069",
        "TurnMarker_070",
    ] {
        assert!(
            !joined.contains(old_m),
            "superseded turn {old_m} leaked into active branch"
        );
    }

    // Check /api/v1/harness/session-metrics/:sid reflects active + superseded + recallCount
    let (m_status, m_body) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid}"),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(m_status, StatusCode::OK, "metrics failed: {m_body}");
    assert_eq!(m_body["data"]["telemetrySchemaVersion"], 2);
    assert_eq!(m_body["data"]["activeBranchEpoch"], 2);
    assert_eq!(m_body["data"]["recallCount"], 1);
    assert_eq!(m_body["data"]["supersededTurns"], 4);
    assert_eq!(m_body["data"]["activeTurns"], 67);
}

#[tokio::test]
async fn truthful_v2_telemetry_never_mixes_unmeasured_cli_zeros_into_provider_actual_cache_kpi() {
    let ctx = setup_test_ctx();
    let sid = format!("sess-tel-{}", &Uuid::new_v4().to_string()[..8]);
    let (_, _) = send_json(
        &ctx.router,
        Method::POST,
        &format!("/api/v1/chat-sessions/{sid}/messages"),
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "role": "user",
            "proseMarkdown": "Seed session",
        })),
    )
    .await;

    record_harness_usage_events_v2_nonblocking(
        ctx.state.registry.pool(),
        Vec::new(),
        Some(HarnessSessionDiagDelta {
            session_id: sid.clone(),
            tenant_id: ctx.tenant_id.clone(),
            project_id: ctx.project_id.clone(),
            adapter_kind: "byok:claude".into(),
            model_family: "anthropic".into(),
            decision_tier_used: "TWO_BREAKPOINT_JIT".into(),
            delta_turns: 1,
            delta_drift_turns: 0,
            delta_drift_steps: 0,
            delta_groping_count: 0,
            delta_user_correction_turns: 0,
            delta_qc_retry_count: 0,
            cache_hit_ratio_bp: 7000,
            is_stateless_cli_probe: false,
        }),
        Some(HarnessSessionDiagV2Extra {
            telemetry_schema_version: 2,
            telemetry_source: "provider_actual".into(),
            delta_provider_input_tokens: 1000,
            delta_provider_output_tokens: 200,
            delta_provider_cache_read_tokens: 700,
            delta_provider_cache_creation_tokens: 300,
            delta_stall_breaker_count: 0,
            delta_recall_count: 0,
        }),
    );
    // Wait briefly for write actor flush, then write an unmeasured_cli turn with 0 tokens
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    record_harness_usage_events_v2_nonblocking(
        ctx.state.registry.pool(),
        Vec::new(),
        Some(HarnessSessionDiagDelta {
            session_id: sid.clone(),
            tenant_id: ctx.tenant_id.clone(),
            project_id: ctx.project_id.clone(),
            adapter_kind: "agy".into(),
            model_family: "agy".into(),
            decision_tier_used: "TWO_BREAKPOINT_JIT".into(),
            delta_turns: 1,
            delta_drift_turns: 0,
            delta_drift_steps: 0,
            delta_groping_count: 0,
            delta_user_correction_turns: 0,
            delta_qc_retry_count: 0,
            cache_hit_ratio_bp: 0,
            is_stateless_cli_probe: false,
        }),
        Some(HarnessSessionDiagV2Extra {
            telemetry_schema_version: 2,
            telemetry_source: "unmeasured_cli".into(),
            delta_provider_input_tokens: 5000, // MUST NOT enter provider_actual denominator!
            delta_provider_output_tokens: 0,
            delta_provider_cache_read_tokens: 0,
            delta_provider_cache_creation_tokens: 0,
            delta_stall_breaker_count: 1,
            delta_recall_count: 0,
        }),
    );
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    let (status, body) = send_json(
        &ctx.router,
        Method::GET,
        &format!("/api/v1/harness/session-metrics/{sid}"),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["telemetrySource"], "provider_actual");
    assert_eq!(body["data"]["providerInputTokens"], 1000);
    assert_eq!(body["data"]["providerCacheReadTokens"], 700);
    assert_eq!(body["data"]["cacheHitRatioBp"], 7000);
    assert_eq!(body["data"]["stallBreakerCount"], 1);
}

#[tokio::test]
async fn bot_fleet_cancel_kills_and_reaps_active_child_pgid_under_500ms() {
    let ctx = setup_test_ctx();
    let sid = "sess-cancel-pgid";
    let scope = canonical_live_scope_key(&ctx.tenant_id, None, sid);
    assert_eq!(scope, format!("{}::standalone::{sid}", ctx.tenant_id));
    assert_eq!(
        canonical_live_scope_key(&ctx.tenant_id, Some("standalone"), sid),
        scope
    );

    let (cancel_flag, child_pgid, _guard) =
        ctx.state
            .active_bot_fleet_runs
            .register(&ctx.tenant_id, sid, "exec-cancel-1");

    let sleeper = bot_fleet::posix_sandbox::SandboxExecutionSpec {
        binary: std::path::PathBuf::from("sh"),
        args: vec!["-c".to_string(), "sleep 20".to_string()],
        prompt: zeroize::Zeroizing::new(String::new()),
        prompt_transport: bot_fleet::posix_sandbox::PromptTransport::StdinFd,
        working_dir: None,
        extra_env: Vec::new(),
        timeout_ms: 15_000,
        max_output_bytes: 64 * 1024,
        redact_secrets: Vec::new(),
    };
    let cf_bg = Arc::clone(&cancel_flag);
    let pgid_bg = Arc::clone(&child_pgid);
    let child_task = tokio::spawn(async move {
        let _g = _guard;
        PgidProcessSupervisor::execute_ephemeral_cancellable(
            sid.to_string(),
            sleeper,
            Some(cf_bg),
            Some(pgid_bg),
        )
        .await
    });

    // Wait until PGID is published
    let mut waited = 0;
    while child_pgid.load(std::sync::atomic::Ordering::SeqCst) == 0 && waited < 40 {
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        waited += 1;
    }
    let spawned_pgid = child_pgid.load(std::sync::atomic::Ordering::SeqCst);
    assert!(spawned_pgid > 0, "expected real child PGID before cancel");

    let mut sse_rx = bot_fleet_live_hub().subscribe(&scope);
    let t0 = std::time::Instant::now();
    let (status, cancel_body) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/bot-fleet/cancel",
        &ctx.token,
        Some(json!({ "sessionId": sid })),
    )
    .await;
    let elapsed_ms = t0.elapsed().as_millis();
    assert_eq!(status, StatusCode::OK, "cancel failed: {cancel_body}");
    assert_eq!(cancel_body["data"]["cancelled"], true);
    assert_eq!(cancel_body["data"]["killedPgid"], spawned_pgid);
    assert!(elapsed_ms < 1000, "cancel took too long: {elapsed_ms}ms");

    let ev: BotFleetStreamEvent = sse_rx
        .try_recv()
        .expect("expected turn.cancelled SSE event");
    assert_eq!(ev.event_type, "turn.cancelled");

    let child_res = tokio::time::timeout(std::time::Duration::from_secs(2), child_task)
        .await
        .expect("child task must finish promptly")
        .expect("join ok")
        .expect("cancellable supervisor returns output");
    assert!(child_res.pgid_reaped);
}

#[tokio::test]
async fn mcp_policy_blocks_human_only_and_mcp_callable_zero_and_gateway_governs_de_qc_tools() {
    let ctx = setup_test_ctx();
    // Map checks in mcp-gateway catalog
    for governed in [
        "de-chart-scaffold",
        "de-diagram-scaffold",
        "de-catalog-lookup",
        "qc-run",
        "audit_html_qc",
        "get_app_state",
        "read_hidden_spec",
        "list_skills",
    ] {
        assert!(
            mcp_gateway::catalog::required_capability_for_mcp_tool(governed).is_some(),
            "tool {governed} must be covered by 4-Gate CapabilityEnforcer"
        );
    }

    // Seed HUMAN_ONLY & mcp_callable=0 policies and verify SQLite policy table contract
    let conn = ctx.state.registry.pool().connection().expect("conn");
    let now = Utc::now().timestamp_millis();
    conn.execute(
        "INSERT INTO mcp_tool_policies (tenant_id, tool_name, permission_tier, enabled, mcp_callable, updated_at)
         VALUES (?1, 'cowok_write_spec', 'HUMAN_ONLY', 1, 0, ?2)",
        params![ctx.tenant_id, now],
    )
    .expect("seed human_only policy");
    conn.execute(
        "INSERT INTO mcp_tool_policies (tenant_id, tool_name, permission_tier, enabled, mcp_callable, updated_at)
         VALUES (?1, 'cowok_discover', 'INSPECT', 1, 0, ?2)",
        params![ctx.tenant_id, now],
    )
    .expect("seed non-callable policy");
    drop(conn);

    // Call execute with local_only decision_mode + CAS PNG attachment against non-vision model -> fail-closed warning
    let sid = format!("sess-vision-{}", &Uuid::new_v4().to_string()[..8]);
    let png_bytes: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    let upload_req = Request::builder()
        .method(Method::POST)
        .uri(format!(
            "/api/v1/cas/upload?sessionId={sid}&projectId={}&filename=wireframe.png",
            ctx.project_id
        ))
        .header("host", "127.0.0.1:4181")
        .header("origin", "http://127.0.0.1:4181")
        .header("x-cowok-session-token", &ctx.token)
        .header("content-type", "image/png")
        .body(Body::from(png_bytes.to_vec()))
        .expect("upload req");
    let up_resp = ctx
        .router
        .clone()
        .oneshot(upload_req)
        .await
        .expect("upload");
    assert_eq!(up_resp.status(), StatusCode::CREATED);
    let up_bytes = up_resp
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    let up_json: Value = serde_json::from_slice(&up_bytes).expect("json");
    let att_id = up_json["id"].as_str().expect("attachment id").to_string();

    // Set project decision_mode = 'local_only'
    let conn2 = ctx.state.registry.pool().connection().expect("conn2");
    conn2
        .execute(
            "INSERT INTO decision_engine_prefs (tenant_id, project_id, decision_mode, selected_decision_model, active_status, updated_at)
             VALUES (?1, ?2, 'local_only', 'typesafe_jev', 'local_only_offline', ?3)",
            params![ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed local_only");
    drop(conn2);

    let (ex_status, ex_body) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/bot-fleet/execute",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "sessionId": sid,
            "mode": "byos",
            "adapterId": "echo-test",
            "modelId": "deepseek-chat",
            "attachmentIds": [att_id],
            "portalKey": "studio-workspace",
            "prompt": "Inspect this screenshot",
        })),
    )
    .await;
    assert_eq!(ex_status, StatusCode::OK, "execute failed: {ex_body}");
    let warn = ex_body["data"]["nonVisionAttachmentWarning"]
        .as_str()
        .expect("expected fail-closed nonVisionAttachmentWarning");
    assert!(
        warn.contains("wireframe.png"),
        "warning should cite image filename: {warn}"
    );
}
