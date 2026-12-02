// @story 16.2
// @implements AC-03, AC-04, AC-05 (V37 Migration, Hard local_only Lock, TypeSafe JEV, Legacy gemini CLI Purge & ManualOnly BYOS)
use std::fs;
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    routing::post,
    Json, Router,
};
use bot_fleet::{
    resolve_decision_endpoint_url, AccountSwitchPolicy, ByokCredential, ByokGatewayRouter,
    CliAdapterRegistry, CooldownTracker, DecisionCascadeClient, DecisionModelId, DecisionPolicy,
    CANONICAL_BYOK_PROVIDERS,
};
use chrono::Utc;
use domain::decision::{CascadeStage, ConfidenceKind, DecisionRouteInput, DecisionTier};
use harness_daemon::daemon_auth::{DaemonAuthState, FlowPrincipal};
use harness_daemon::lockfile::{CURRENT_SCHEMA_VERSION, DAEMON_MIN_SCHEMA_VERSION};
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;
use zeroize::Zeroizing;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

const SHA_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
static ENV_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn setup_daemon() -> (
    tempfile::TempDir,
    Arc<DaemonAppState>,
    Router,
    String,
    String,
    String,
) {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design").join("daemon-16-2.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_a = "22222222-2222-4222-8222-222222222222".to_string();
    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-a', 'proj-162', 'Story 16.2 Proj', ?2, '', 'ACTIVE', 1000, 1000)",
            params![project_a, dir.path().to_string_lossy().as_ref()],
        )
        .expect("seed project");
    }

    let auth =
        DaemonAuthState::from_registry_root_with_pool(dir.path(), Some(registry.pool().clone()));
    let tok_a = "cwk_sess_162_editor_a".to_string();
    auth.insert_session(
        tok_a.clone(),
        FlowPrincipal {
            tenant_id: "tenant-a".to_string(),
            user_id: "user-a".to_string(),
            role: "editor".to_string(),
        },
        Utc::now().timestamp() + 3600,
    );
    let human_tok_a = auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-a".to_string(),
            user_id: "user-a".to_string(),
            role: "editor".to_string(),
        },
        Utc::now().timestamp() + 3600,
    );

    let state = Arc::new(DaemonAppState::with_auth(
        registry,
        "127.0.0.1".to_string(),
        4170,
        auth,
    ));
    let router = build_router((*state).clone());
    (dir, state, router, tok_a, human_tok_a, project_a)
}

async fn send_req(
    app: &Router,
    method: Method,
    uri: &str,
    tok: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", tok);
    let req = if let Some(json_body) = body {
        builder = builder.header("content-type", "application/json");
        builder
            .body(Body::from(json_body.to_string()))
            .expect("req")
    } else {
        builder.body(Body::empty()).expect("req")
    };
    let resp = app.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

#[tokio::test]
async fn ac03_v37_schema_lockfile_37_and_local_only_zero_outbound_even_with_chat_byok_keys() {
    const {
        assert!(CURRENT_SCHEMA_VERSION >= 38);
        assert!(DAEMON_MIN_SCHEMA_VERSION >= 38);
    }
    assert!(CANONICAL_BYOK_PROVIDERS.contains(&"typesafe"));

    let (_dir, state, router, tok_a, human_tok_a, project_a) = setup_daemon();

    // 1. V37 tables exist and enforce CHECK constraints
    {
        let conn = state.registry.pool().connection().expect("conn");
        let bad_mode = conn.execute(
            "INSERT INTO decision_engine_prefs (tenant_id, project_id, decision_mode, selected_decision_model, updated_at)
             VALUES ('tenant-a', '__global__', 'unsafe_mode', 'typesafe_jev', 1000)",
            [],
        );
        assert!(
            bad_mode.is_err(),
            "CHECK constraint must reject unknown decision_mode"
        );

        let bad_switch = conn.execute(
            "INSERT INTO byos_accounts (id, tenant_id, provider_id, account_label, auth_method, credential_ref, is_active, switch_policy, created_at, updated_at)
             VALUES ('acc-bad', 'tenant-a', 'agy', 'a@test.com', 'cli_oauth', 'cli://agy/a', 1, 'auto_rotate', 1000, 1000)",
            [],
        );
        assert!(
            bad_switch.is_err(),
            "CHECK constraint must reject non-manual_only switch_policy"
        );
    }

    // 2. GET /api/v1/decision/config defaults fail-closed to local_only + typesafe_jev
    let (st_get, body_get) = send_req(
        &router,
        Method::GET,
        &format!("/api/v1/decision/config?projectId={project_a}"),
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_get, StatusCode::OK, "{body_get}");
    assert_eq!(body_get["data"]["decisionMode"], "local_only");
    assert_eq!(body_get["data"]["selectedDecisionModel"], "typesafe_jev");
    assert_eq!(body_get["data"]["activeStatus"], "local_only_offline");

    // 3. Spawn mock HTTP server to count ANY outbound request from DecisionCascadeClient
    let outbound_hits = Arc::new(AtomicUsize::new(0));
    let hits_clone = Arc::clone(&outbound_hits);
    let hits_clone_jev = Arc::clone(&outbound_hits);
    let app = Router::new()
        .route(
            "/v1/chat/completions",
            post(move || {
                let h = Arc::clone(&hits_clone);
                async move {
                    h.fetch_add(1, Ordering::SeqCst);
                    Json(json!({ "choices": [{ "message": { "content": "{\"verdict_label\":\"ROUTE_OPT_SKILL\"}" } }] }))
                }
            }),
        )
        .route(
            "/v1/jev/decide",
            post(move || {
                let h = Arc::clone(&hits_clone_jev);
                async move {
                    h.fetch_add(1, Ordering::SeqCst);
                    Json(json!({ "verdict_label": "ROUTE_OPT_SKILL" }))
                }
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    let srv = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let chat_url = format!("http://{addr}/v1/chat/completions");
    let jev_url = format!("http://{addr}/v1/jev/decide");

    // 4. Hard local_only lock: even with prefer_external_tier=true AND both chat + decision keys, 0 HTTP calls occur!
    let client_local = DecisionCascadeClient::new()
        .with_allow_loopback_for_test(true)
        .with_vault_lookup(Arc::new({
            let chat_url = chat_url.clone();
            let jev_url = jev_url.clone();
            move |_| {
                vec![
                    ByokCredential {
                        provider_id: "openai".to_string(),
                        api_key: Zeroizing::new("sk-chat-key-never-borrowed-12345".to_string()),
                        endpoint_url: Some(chat_url.clone()),
                        model_id: Some("gpt-4.1".to_string()),
                    },
                    ByokCredential {
                        provider_id: "typesafe_jev".to_string(),
                        api_key: Zeroizing::new("jev_live_token_1234567890".to_string()),
                        endpoint_url: Some(jev_url.clone()),
                        model_id: Some("typesafe-jev-v1".to_string()),
                    },
                ]
            }
        }));

    let input = DecisionRouteInput {
        project_id: project_a.clone(),
        stage: CascadeStage::Decision1,
        prompt: "ambiguous prompt xyzzy".to_string(),
        context: "".to_string(),
        untrusted_artifact_sha256: SHA_A.to_string(),
        attempt_number: 1,
        prior_verdicts: vec![],
        stale_file_sha256: None,
        current_file_sha256: None,
        candidates: vec![],
        rubric_pair: None,
        prefer_external_tier: true,
    };
    let out_local = client_local
        .route("tenant-a", &input)
        .await
        .expect("local route");
    assert_eq!(
        outbound_hits.load(Ordering::SeqCst),
        0,
        "local_only must emit 0 outbound bytes"
    );
    assert!(
        matches!(
            out_local.confidence_kind,
            ConfidenceKind::ExactMatch | ConfidenceKind::DeterministicFallback
        ),
        "local_only must stay strictly in Tier 1/Tier 3 offline (got {:?})",
        out_local.confidence_kind
    );
    assert!(matches!(
        out_local.tier_used,
        DecisionTier::LocalFts5Bm25 | DecisionTier::HeuristicFallback
    ));

    // 5. ThirdPartyAllowed with ONLY chat openai/claude keys MUST NOT borrow creds.first() -> still 0 outbound hits!
    let client_no_borrow = DecisionCascadeClient::from_policy(DecisionPolicy::third_party(
        DecisionModelId::TypesafeJev,
    ))
    .with_allow_loopback_for_test(true)
    .with_vault_lookup(Arc::new({
        let chat_url = chat_url.clone();
        move |_| {
            vec![ByokCredential {
                provider_id: "openai".to_string(),
                api_key: Zeroizing::new("sk-chat-key-never-borrowed-12345".to_string()),
                endpoint_url: Some(chat_url.clone()),
                model_id: Some("gpt-4.1".to_string()),
            }]
        }
    }));
    let out_no_borrow = client_no_borrow
        .route("tenant-a", &input)
        .await
        .expect("no-borrow route");
    assert_eq!(
        outbound_hits.load(Ordering::SeqCst),
        0,
        "creds.first() chat-key fallback must be deleted"
    );
    assert_eq!(
        out_no_borrow.confidence_kind,
        ConfidenceKind::DeterministicFallback
    );

    // 6. ThirdPartyAllowed with explicit typesafe_jev key routes to DecisionTier::TypesafeJev
    let default_jev_ep = resolve_decision_endpoint_url(
        &ByokCredential {
            provider_id: "typesafe_jev".to_string(),
            api_key: Zeroizing::new("jev_test_token_1234567890".to_string()),
            endpoint_url: None,
            model_id: None,
        },
        "typesafe_jev",
    );
    assert_eq!(
        default_jev_ep.as_deref(),
        Some("https://api.typesafe.ai/v1/systemone")
    );

    let client_jev = DecisionCascadeClient::from_policy(DecisionPolicy::third_party(
        DecisionModelId::TypesafeJev,
    ))
    .with_allow_loopback_for_test(true)
    .with_vault_lookup(Arc::new({
        let jev_url = jev_url.clone();
        move |_| {
            vec![ByokCredential {
                provider_id: "typesafe_jev".to_string(),
                api_key: Zeroizing::new("jev_live_token_1234567890".to_string()),
                endpoint_url: Some(jev_url.clone()),
                model_id: Some("typesafe-jev-v1".to_string()),
            }]
        }
    }));
    let out_jev = client_jev
        .route("tenant-a", &input)
        .await
        .expect("typesafe jev route");
    assert_eq!(out_jev.tier_used, DecisionTier::TypesafeJev);
    assert_eq!(out_jev.confidence_kind, ConfidenceKind::ModelVerdict);
    assert_eq!(out_jev.verdict_label, "ROUTE_OPT_SKILL");
    assert_eq!(outbound_hits.load(Ordering::SeqCst), 1);

    // 7. Non-human editor session MUST NOT unlock third_party_allowed (403 HUMAN_APPROVAL_REQUIRED)
    let (st_non_human, body_non_human) = send_req(
        &router,
        Method::PUT,
        "/api/v1/decision/config",
        &tok_a,
        Some(json!({
            "projectId": project_a,
            "decisionMode": "third_party_allowed",
            "selectedDecisionModel": "gemini_decision_1"
        })),
    )
    .await;
    assert_eq!(st_non_human, StatusCode::FORBIDDEN, "{body_non_human}");
    assert_eq!(body_non_human["error"]["code"], "HUMAN_APPROVAL_REQUIRED");

    // Untrusted endpointOverride is rejected with 422 INVALID_ENDPOINT
    let (st_bad_ep, body_bad_ep) = send_req(
        &router,
        Method::PUT,
        "/api/v1/decision/config",
        &human_tok_a,
        Some(json!({
            "projectId": project_a,
            "decisionMode": "third_party_allowed",
            "selectedDecisionModel": "gemini_decision_1",
            "endpointOverride": "https://evil.example.com/v1"
        })),
    )
    .await;
    assert_eq!(st_bad_ep, StatusCode::UNPROCESSABLE_ENTITY, "{body_bad_ep}");
    assert_eq!(body_bad_ep["error"]["code"], "INVALID_ENDPOINT");

    // HumanWorkbenchSession persists mode + model + default cross-provider failover OFF
    let (st_put, body_put) = send_req(
        &router,
        Method::PUT,
        "/api/v1/decision/config",
        &human_tok_a,
        Some(json!({
            "projectId": project_a,
            "decisionMode": "third_party_allowed",
            "selectedDecisionModel": "gemini_decision_1"
        })),
    )
    .await;
    assert_eq!(st_put, StatusCode::OK, "{body_put}");
    assert_eq!(body_put["data"]["decisionMode"], "third_party_allowed");
    assert_eq!(
        body_put["data"]["selectedDecisionModel"],
        "gemini_decision_1"
    );
    assert_eq!(body_put["data"]["activeStatus"], "not_configured");
    assert_eq!(body_put["data"]["allowCrossProviderFailover"], false);

    // Also verify POST /api/v1/decision/route when local_only is restored still blocks outbound even with chat key in vault
    let (st_put_local, _) = send_req(
        &router,
        Method::PUT,
        "/api/v1/decision/config",
        &human_tok_a,
        Some(json!({
            "projectId": project_a,
            "decisionMode": "local_only",
            "selectedDecisionModel": "typesafe_jev"
        })),
    )
    .await;
    assert_eq!(st_put_local, StatusCode::OK);

    // Store an openai chat key in vault and verify POST /api/v1/decision/route stays local
    let (st_vault, _) = send_req(
        &router,
        Method::POST,
        "/api/v1/vault/keys",
        &tok_a,
        Some(json!({
            "providerId": "openai",
            "apiKey": "sk-proj-fakechatkey1234567890",
            "vaultMode": "ram_only"
        })),
    )
    .await;
    assert_eq!(st_vault, StatusCode::OK);

    let (st_route, body_route) = send_req(
        &router,
        Method::POST,
        "/api/v1/decision/route",
        &tok_a,
        Some(json!({
            "projectId": project_a,
            "stage": "DECISION_1",
            "prompt": "zzzzqqqq wwwwvvvv",
            "context": "",
            "untrustedArtifactSha256": SHA_A,
            "attemptNumber": 1,
            "priorVerdicts": [],
            "preferExternalTier": true
        })),
    )
    .await;
    assert_eq!(st_route, StatusCode::OK, "{body_route}");
    assert_eq!(
        body_route["data"]["output"]["tierUsed"],
        "HEURISTIC_FALLBACK"
    );

    srv.abort();
}

#[tokio::test]
async fn ac04_legacy_gemini_cli_purged_while_agy_gemini_auth_and_byok_gemini_work() {
    let _g = ENV_LOCK.lock().await;
    assert!(
        CliAdapterRegistry::get("gemini").is_none(),
        "Legacy 'gemini' CLI must be purged from CliAdapterRegistry"
    );
    assert!(
        CliAdapterRegistry::get("agy").is_some(),
        "'agy' adapter must remain registered"
    );

    let tmp = tempdir().expect("tempdir");
    let fake_home = tmp.path().join("home");
    let gemini_dir = fake_home.join(".gemini");
    fs::create_dir_all(&gemini_dir).unwrap();
    fs::write(
        gemini_dir.join("oauth_creds.json"),
        "{\"access_token\":\"tok\"}",
    )
    .unwrap();
    fs::write(
        gemini_dir.join("google_accounts.json"),
        "{\"active\":\"agy.user@cowok.ai\"}",
    )
    .unwrap();

    let bin_dir = tmp.path().join("bin");
    fs::create_dir_all(&bin_dir).unwrap();
    let agy_stub = bin_dir.join("agy");
    fs::write(&agy_stub, "#!/bin/sh\necho 'agy 1.0.0'\n").unwrap();
    #[cfg(unix)]
    fs::set_permissions(&agy_stub, PermissionsExt::from_mode(0o755)).unwrap();

    let orig_home = std::env::var_os("HOME");
    let orig_path = std::env::var_os("PATH");
    let orig_gem_key = std::env::var_os("GEMINI_API_KEY");
    let orig_goog_key = std::env::var_os("GOOGLE_API_KEY");
    let orig_agy_key = std::env::var_os("ANTIGRAVITY_API_KEY");
    std::env::set_var("HOME", &fake_home);
    std::env::set_var("PATH", bin_dir.to_string_lossy().as_ref());
    std::env::remove_var("GEMINI_API_KEY");
    std::env::remove_var("GOOGLE_API_KEY");
    std::env::remove_var("ANTIGRAVITY_API_KEY");

    let (_dir, _state, router, tok_a, _human_tok_a, _proj) = setup_daemon();

    // 1. CLI Matrix omits legacy "gemini" CLI while detecting "agy" via ~/.gemini/*
    let (st_cli, body_cli) = send_req(
        &router,
        Method::GET,
        "/api/v1/doctor/cli-matrix",
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_cli, StatusCode::OK, "{body_cli}");
    let clis = body_cli["clis"].as_array().unwrap();
    assert!(!clis.iter().any(|c| c["id"] == "gemini"));
    let agy = clis
        .iter()
        .find(|c| c["id"] == "agy")
        .expect("agy in matrix");
    assert_eq!(agy["installed"], true);
    assert_eq!(agy["authenticated"], true);
    assert_eq!(agy["accountLabel"], "agy.user@cowok.ai");

    // 2. 1-Click BYOS setup rejects legacy "gemini" CLI with SsotApiError envelope
    let (st_bad_setup, body_bad_setup) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({ "providerId": "gemini", "action": "detect" })),
    )
    .await;
    assert_eq!(st_bad_setup, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body_bad_setup["error"]["code"], "UNSUPPORTED_BYOS_CLI");

    // 3. 1-Click BYOS setup succeeds for "agy" and records account with switchPolicy = manual_only
    let (st_agy_setup, body_agy) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({ "providerId": "agy", "action": "detect" })),
    )
    .await;
    assert_eq!(st_agy_setup, StatusCode::OK, "{body_agy}");
    assert_eq!(body_agy["data"]["installed"], true);
    assert_eq!(body_agy["data"]["authenticated"], true);
    assert_eq!(body_agy["data"]["accountLabel"], "agy.user@cowok.ai");
    assert_eq!(body_agy["data"]["switchPolicy"], "manual_only");

    // 4. BYOK "gemini" and "typesafe_jev" syntax verification still work
    let gemini_dry_run_key = format!("{}{}", "AIzaSy", "FakeGeminiKeyForSyntaxCheck123456");
    let (st_gem_key, body_gem_key) = send_req(
        &router,
        Method::POST,
        "/api/v1/doctor/verify-key",
        &tok_a,
        Some(json!({
            "providerId": "gemini",
            "apiKey": gemini_dry_run_key,
            "dryRunFormatOnly": true
        })),
    )
    .await;
    assert_eq!(st_gem_key, StatusCode::OK, "{body_gem_key}");
    assert_eq!(body_gem_key["valid"], true);

    let (st_jev_key, body_jev_key) = send_req(
        &router,
        Method::POST,
        "/api/v1/doctor/verify-key",
        &tok_a,
        Some(json!({
            "providerId": "typesafe_jev",
            "apiKey": "jev_live_syntax_check_123456",
            "dryRunFormatOnly": true
        })),
    )
    .await;
    assert_eq!(st_jev_key, StatusCode::OK, "{body_jev_key}");
    assert_eq!(body_jev_key["valid"], true);

    if let Some(h) = orig_home {
        std::env::set_var("HOME", h);
    } else {
        std::env::remove_var("HOME");
    }
    if let Some(p) = orig_path {
        std::env::set_var("PATH", p);
    } else {
        std::env::remove_var("PATH");
    }
    if let Some(v) = orig_gem_key {
        std::env::set_var("GEMINI_API_KEY", v);
    }
    if let Some(v) = orig_goog_key {
        std::env::set_var("GOOGLE_API_KEY", v);
    }
    if let Some(v) = orig_agy_key {
        std::env::set_var("ANTIGRAVITY_API_KEY", v);
    }
}

#[tokio::test]
async fn ac05_manual_only_forbids_same_provider_429_auto_rotation_and_supports_manual_switch() {
    let _g = ENV_LOCK.lock().await;
    let tmp = tempdir().expect("tempdir");
    let fake_home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    fs::create_dir_all(&fake_home).unwrap();
    fs::create_dir_all(&bin_dir).unwrap();

    let orig_home = std::env::var_os("HOME");
    let orig_path = std::env::var_os("PATH");
    let orig_gem_key = std::env::var_os("GEMINI_API_KEY");
    let orig_goog_key = std::env::var_os("GOOGLE_API_KEY");
    let orig_agy_key = std::env::var_os("ANTIGRAVITY_API_KEY");
    std::env::set_var("HOME", &fake_home);
    std::env::set_var("PATH", bin_dir.to_string_lossy().as_ref());
    std::env::remove_var("GEMINI_API_KEY");
    std::env::remove_var("GOOGLE_API_KEY");
    std::env::remove_var("ANTIGRAVITY_API_KEY");

    let (_dir, state, router, tok_a, _human_tok_a, _proj) = setup_daemon();

    // 0. Uninstalled/unauthenticated CLI + custom accountLabel MUST NOT forge authenticated=true or byos_accounts row (C-02)
    let (st_unauth, b_unauth) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "agy",
            "action": "register_account",
            "accountLabel": "forged@cowok.ai"
        })),
    )
    .await;
    assert_eq!(st_unauth, StatusCode::OK, "{b_unauth}");
    assert_eq!(b_unauth["data"]["authenticated"], false);
    assert_eq!(b_unauth["data"]["status"], "not_installed");
    assert_eq!(b_unauth["data"]["accounts"].as_array().unwrap().len(), 0);

    // Install stub binary WITHOUT creds -> installed && !passive_ok => status="needs_auth"
    let agy_stub = bin_dir.join("agy");
    fs::write(&agy_stub, "#!/bin/sh\necho 'agy 1.0.0'\n").unwrap();
    #[cfg(unix)]
    fs::set_permissions(&agy_stub, PermissionsExt::from_mode(0o755)).unwrap();

    let (st_needs, b_needs) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "agy",
            "action": "register_account",
            "accountLabel": "forged@cowok.ai"
        })),
    )
    .await;
    assert_eq!(st_needs, StatusCode::OK, "{b_needs}");
    assert_eq!(b_needs["data"]["installed"], true);
    assert_eq!(b_needs["data"]["authenticated"], false);
    assert_eq!(b_needs["data"]["status"], "needs_auth");
    assert_eq!(b_needs["data"]["accounts"].as_array().unwrap().len(), 0);

    // Provide real local OAuth credentials so installed && passive_ok => authenticated=true
    let gemini_dir = fake_home.join(".gemini");
    fs::create_dir_all(&gemini_dir).unwrap();
    fs::write(
        gemini_dir.join("oauth_creds.json"),
        "{\"access_token\":\"tok\"}",
    )
    .unwrap();

    // 1. Register two accounts on the same provider ("agy") -> second stays inactive (ManualOnly)
    let (st1, b1) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "agy",
            "action": "register_account",
            "accountLabel": "work@cowok.ai"
        })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK, "{b1}");
    assert_eq!(b1["data"]["status"], "ready");

    let (st2, b2) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "agy",
            "action": "register_account",
            "accountLabel": "personal@cowok.ai"
        })),
    )
    .await;
    assert_eq!(st2, StatusCode::OK, "{b2}");

    let (st_list, b_list) = send_req(
        &router,
        Method::GET,
        "/api/v1/byos/accounts?providerId=agy",
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_list, StatusCode::OK, "{b_list}");
    assert_eq!(b_list["data"]["switchPolicy"], "manual_only");
    let accounts = b_list["data"]["accounts"].as_array().unwrap();
    assert_eq!(accounts.len(), 2);
    let work_acc = accounts
        .iter()
        .find(|a| a["accountLabel"] == "work@cowok.ai")
        .unwrap();
    let personal_acc = accounts
        .iter()
        .find(|a| a["accountLabel"] == "personal@cowok.ai")
        .unwrap();
    assert_eq!(work_acc["isActive"], true);
    assert_eq!(personal_acc["isActive"], false);

    // Seed cooldown on active work@cowok.ai and verify manual switch preserves sibling cooldown
    let future_cd = Utc::now().timestamp_millis() + 120_000;
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "UPDATE byos_accounts SET cooldown_until = ?1, last_error_code = 'HTTP_429' WHERE id = ?2",
            params![future_cd, work_acc["id"].as_str().unwrap()],
        )
        .unwrap();
    }

    // 2. Manual switch promotes personal@cowok.ai and deactivates work@cowok.ai without wiping work's cooldown
    let personal_id = personal_acc["id"].as_str().unwrap();
    let (st_sw, b_sw) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/accounts/switch",
        &tok_a,
        Some(json!({ "providerId": "agy", "accountId": personal_id })),
    )
    .await;
    assert_eq!(st_sw, StatusCode::OK, "{b_sw}");
    assert_eq!(
        b_sw["data"]["activeAccount"]["accountLabel"],
        "personal@cowok.ai"
    );
    assert_eq!(b_sw["data"]["activeAccount"]["isActive"], true);
    assert_eq!(b_sw["data"]["switchPolicy"], "manual_only");

    let (_, b_list_after) = send_req(
        &router,
        Method::GET,
        "/api/v1/byos/accounts?providerId=agy",
        &tok_a,
        None,
    )
    .await;
    let work_after = b_list_after["data"]["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["accountLabel"] == "work@cowok.ai")
        .unwrap();
    assert_eq!(work_after["cooldownUntil"], json!(future_cd));

    // Unknown accountId returns 404 with SsotApiError envelope
    let (st_404, b_404) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/accounts/switch",
        &tok_a,
        Some(json!({ "providerId": "agy", "accountId": "missing-id" })),
    )
    .await;
    assert_eq!(st_404, StatusCode::NOT_FOUND, "{b_404}");
    assert_eq!(b_404["error"]["code"], "BYOS_ACCOUNT_NOT_FOUND");

    // 3. ByokGatewayRouter defaults allow_cross_provider_failover = false & enforces ManualOnly
    let default_gw = ByokGatewayRouter::new(CooldownTracker::new());
    assert!(!default_gw.allow_cross_provider_failover());
    let router_gw = ByokGatewayRouter::with_loopback_test_endpoints(CooldownTracker::new());
    assert!(!router_gw.allow_cross_provider_failover());
    assert_eq!(
        router_gw.account_switch_policy(),
        AccountSwitchPolicy::ManualOnly
    );

    if let Some(h) = orig_home {
        std::env::set_var("HOME", h);
    } else {
        std::env::remove_var("HOME");
    }
    if let Some(p) = orig_path {
        std::env::set_var("PATH", p);
    } else {
        std::env::remove_var("PATH");
    }
    if let Some(v) = orig_gem_key {
        std::env::set_var("GEMINI_API_KEY", v);
    }
    if let Some(v) = orig_goog_key {
        std::env::set_var("GOOGLE_API_KEY", v);
    }
    if let Some(v) = orig_agy_key {
        std::env::set_var("ANTIGRAVITY_API_KEY", v);
    }

    let acc1_hits = Arc::new(AtomicUsize::new(0));
    let acc2_hits = Arc::new(AtomicUsize::new(0));
    let h1 = Arc::clone(&acc1_hits);
    let h2 = Arc::clone(&acc2_hits);
    let app = Router::new()
        .route(
            "/acc1/chat/completions",
            post(move || {
                let c = Arc::clone(&h1);
                async move {
                    c.fetch_add(1, Ordering::SeqCst);
                    (
                        StatusCode::TOO_MANY_REQUESTS,
                        Json(json!({ "error": "rate_limit" })),
                    )
                }
            }),
        )
        .route(
            "/acc2/chat/completions",
            post(move || {
                let c = Arc::clone(&h2);
                async move {
                    c.fetch_add(1, Ordering::SeqCst);
                    (
                        StatusCode::OK,
                        Json(json!({ "choices": [{ "message": { "content": "ok-from-acc2" } }] })),
                    )
                }
            }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = listener.local_addr().unwrap().port();
    listener.set_nonblocking(true).unwrap();
    let tokio_listener = tokio::net::TcpListener::from_std(listener).unwrap();
    let srv = tokio::spawn(async move {
        let _ = axum::serve(tokio_listener, app).await;
    });

    let same_provider_creds = vec![
        ByokCredential {
            provider_id: "openai".to_string(),
            api_key: Zeroizing::new("sk-account-1-active-12345".to_string()),
            endpoint_url: Some(format!("http://127.0.0.1:{port}/acc1/chat/completions")),
            model_id: Some("gpt-4.1".to_string()),
        },
        ByokCredential {
            provider_id: "openai".to_string(),
            api_key: Zeroizing::new("sk-account-2-standby-67890".to_string()),
            endpoint_url: Some(format!("http://127.0.0.1:{port}/acc2/chat/completions")),
            model_id: Some("gpt-4.1".to_string()),
        },
    ];

    let err = router_gw
        .execute_with_failover(
            "tenant-a",
            "hello",
            Some("openai"),
            None,
            &same_provider_creds,
            4000,
        )
        .await
        .expect_err("429 on active account must NOT auto-rotate to second same-provider account");
    assert!(matches!(
        err,
        bot_fleet::BotFleetError::RateLimitedOrUnavailable { .. }
    ));
    assert_eq!(acc1_hits.load(Ordering::SeqCst), 1);
    assert_eq!(
        acc2_hits.load(Ordering::SeqCst),
        0,
        "AccountSwitchPolicy::ManualOnly must prevent any automatic call to 2nd same-provider account"
    );

    srv.abort();
}

#[tokio::test]
async fn ac04_ac05_v38_isolated_profiles_install_validation_and_bridge_busy_lock() {
    let _g = ENV_LOCK.lock().await;
    let tmp = tempdir().expect("tempdir");
    let fake_home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    fs::create_dir_all(&fake_home).unwrap();
    fs::create_dir_all(&bin_dir).unwrap();

    let claude_stub = bin_dir.join("claude");
    fs::write(&claude_stub, "#!/bin/sh\necho 'claude 2.0.0'\n").unwrap();
    #[cfg(unix)]
    fs::set_permissions(&claude_stub, PermissionsExt::from_mode(0o755)).unwrap();

    let claude_creds_dir = fake_home.join(".claude");
    fs::create_dir_all(&claude_creds_dir).unwrap();
    fs::write(
        claude_creds_dir.join(".credentials.json"),
        "{\"oauth\":\"default\"}",
    )
    .unwrap();

    let orig_home = std::env::var_os("HOME");
    let orig_path = std::env::var_os("PATH");
    std::env::set_var("HOME", &fake_home);
    std::env::set_var("PATH", bin_dir.to_string_lossy().as_ref());

    let (_dir, state, router, tok_a, _human_tok_a, _proj) = setup_daemon();

    // 1. POST /api/v1/byos/install rejects unconfirmed & unsupported providers
    let (st_unconf, b_unconf) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/install",
        &tok_a,
        Some(json!({ "providerId": "claude", "confirmed": false })),
    )
    .await;
    assert_eq!(st_unconf, StatusCode::BAD_REQUEST, "{b_unconf}");
    assert_eq!(
        b_unconf["error"]["code"],
        "INSTALLATION_CONFIRMATION_REQUIRED"
    );

    let (st_bad_inst, b_bad_inst) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/install",
        &tok_a,
        Some(json!({ "providerId": "gemini", "confirmed": true })),
    )
    .await;
    assert_eq!(
        st_bad_inst,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{b_bad_inst}"
    );
    assert_eq!(b_bad_inst["error"]["code"], "UNSUPPORTED_BYOS_CLI");

    // When binary is already present, install confirms completed synchronously (202) and poll endpoint works
    let (st_ok_inst, b_ok_inst) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/install",
        &tok_a,
        Some(json!({ "providerId": "claude", "confirmed": true })),
    )
    .await;
    assert_eq!(st_ok_inst, StatusCode::ACCEPTED, "{b_ok_inst}");
    assert_eq!(b_ok_inst["data"]["phase"], "completed");
    assert_eq!(b_ok_inst["data"]["installed"], true);
    let job_id = b_ok_inst["data"]["jobId"].as_str().unwrap().to_string();
    let (st_poll, b_poll) = send_req(
        &router,
        Method::GET,
        &format!("/api/v1/byos/install/{job_id}"),
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_poll, StatusCode::OK, "{b_poll}");
    assert_eq!(b_poll["data"]["jobId"], job_id);

    // 2. Register default claude account + secondary Standby account ("work")
    let (st_def, b_def) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "claude",
            "action": "register_account",
            "accountLabel": "Personal Claude"
        })),
    )
    .await;
    assert_eq!(st_def, StatusCode::OK, "{b_def}");
    assert_eq!(b_def["data"]["profileKey"], "default");
    assert_eq!(b_def["data"]["profileIsolationMode"], "ISOLATED_HOME");

    let (st_work, b_work) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "claude",
            "action": "register_account",
            "accountLabel": "Work Claude",
            "profileKey": "work"
        })),
    )
    .await;
    assert_eq!(st_work, StatusCode::OK, "{b_work}");
    let work_dir = bot_fleet::resolve_provider_profile_dir_for_tenant(
        &fake_home, "tenant-a", "claude", "work",
    )
    .unwrap()
    .expect("tenant-scoped claude work dir");
    assert!(
        work_dir.is_dir(),
        "expected isolated 0o700 dir at {}",
        work_dir.display()
    );
    let tenant_b_work_dir = bot_fleet::resolve_provider_profile_dir_for_tenant(
        &fake_home, "tenant-b", "claude", "work",
    )
    .unwrap()
    .expect("tenant-b claude work dir");
    assert_ne!(
        work_dir, tenant_b_work_dir,
        "distinct tenants must never share profile dirs"
    );
    assert!(!tenant_b_work_dir.exists());
    let accs = b_work["data"]["accounts"].as_array().unwrap();
    assert_eq!(accs.len(), 2);
    let work_acc = accs.iter().find(|a| a["profileKey"] == "work").unwrap();
    assert_eq!(
        work_acc["isActive"], false,
        "2nd account must start Standby"
    );

    // 3. BRIDGE_BUSY (429) blocks switch while active inference counter > 0
    state.byos_active_inferences.fetch_add(1, Ordering::SeqCst);
    let work_id = work_acc["id"].as_str().unwrap();
    let (st_busy, b_busy) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/accounts/switch",
        &tok_a,
        Some(json!({ "providerId": "claude", "accountId": work_id })),
    )
    .await;
    assert_eq!(st_busy, StatusCode::TOO_MANY_REQUESTS, "{b_busy}");
    assert_eq!(b_busy["error"]["code"], "BRIDGE_BUSY");
    state.byos_active_inferences.fetch_sub(1, Ordering::SeqCst);

    // 4. Manual switch activates "work", increments switchEpoch, and reports ISOLATED_HOME
    let (st_sw, b_sw) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/accounts/switch",
        &tok_a,
        Some(json!({ "providerId": "claude", "accountId": work_id })),
    )
    .await;
    assert_eq!(st_sw, StatusCode::OK, "{b_sw}");
    assert_eq!(b_sw["data"]["activeAccount"]["profileKey"], "work");
    assert_eq!(b_sw["data"]["profileIsolationMode"], "ISOLATED_HOME");
    assert!(b_sw["data"]["switchEpoch"].as_u64().unwrap() >= 1);

    // 5. PATCH renames accountLabel cleanly; 404 on unknown accountId
    let (st_patch, b_patch) = send_req(
        &router,
        Method::PATCH,
        &format!("/api/v1/byos/accounts/{work_id}"),
        &tok_a,
        Some(json!({ "accountLabel": "Work Claude Enterprise" })),
    )
    .await;
    assert_eq!(st_patch, StatusCode::OK, "{b_patch}");
    assert_eq!(
        b_patch["data"]["account"]["accountLabel"],
        "Work Claude Enterprise"
    );

    let (st_404, b_404) = send_req(
        &router,
        Method::PATCH,
        "/api/v1/byos/accounts/nonexistent-id",
        &tok_a,
        Some(json!({ "accountLabel": "Missing" })),
    )
    .await;
    assert_eq!(st_404, StatusCode::NOT_FOUND, "{b_404}");
    assert_eq!(b_404["error"]["code"], "BYOS_ACCOUNT_NOT_FOUND");

    // 6. SWITCH_IN_PROGRESS blocks concurrent delete; DELETE disconnects active "work" account
    // WITHOUT auto-promoting standby ("default") under strict ManualOnly!
    state.byos_switch_in_progress.store(true, Ordering::SeqCst);
    let (st_del_race, b_del_race) = send_req(
        &router,
        Method::DELETE,
        &format!("/api/v1/byos/accounts/{work_id}"),
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_del_race, StatusCode::CONFLICT, "{b_del_race}");
    assert_eq!(b_del_race["error"]["code"], "SWITCH_IN_PROGRESS");
    state.byos_switch_in_progress.store(false, Ordering::SeqCst);

    let (st_del, b_del) = send_req(
        &router,
        Method::DELETE,
        &format!("/api/v1/byos/accounts/{work_id}"),
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_del, StatusCode::OK, "{b_del}");
    assert_eq!(b_del["data"]["removedAccountId"], work_id);
    assert!(
        b_del["data"]["promotedAccountId"].is_null(),
        "ManualOnly MUST NOT auto-promote another account on delete: {b_del}"
    );
    let rem = b_del["data"]["accounts"].as_array().unwrap();
    assert_eq!(rem.len(), 1);
    assert_eq!(
        rem[0]["isActive"], false,
        "remaining standby account must stay inactive until manual switch: {b_del}"
    );
    assert_eq!(rem[0]["profileKey"], "default");

    // 7. AGY multi-account uses tenant-scoped ISOLATED_HOME (0o700 dir under byos-profiles/<tenant>/agy/<key>)
    let agy_stub = bin_dir.join("agy");
    fs::write(&agy_stub, "#!/bin/sh\necho 'agy 1.0.0'\n").unwrap();
    #[cfg(unix)]
    fs::set_permissions(&agy_stub, PermissionsExt::from_mode(0o755)).unwrap();
    let agy_gem_dir = fake_home.join(".gemini");
    fs::create_dir_all(&agy_gem_dir).unwrap();
    fs::write(
        agy_gem_dir.join("oauth_creds.json"),
        "{\"access_token\":\"tok\"}",
    )
    .unwrap();

    let (st_agy_work, b_agy_work) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/setup",
        &tok_a,
        Some(json!({
            "providerId": "agy",
            "action": "register_account",
            "accountLabel": "Work AGY",
            "profileKey": "work"
        })),
    )
    .await;
    assert_eq!(st_agy_work, StatusCode::OK, "{b_agy_work}");
    let agy_work_dir =
        bot_fleet::resolve_provider_profile_dir_for_tenant(&fake_home, "tenant-a", "agy", "work")
            .unwrap()
            .expect("tenant-scoped agy work dir");
    assert!(
        agy_work_dir.is_dir(),
        "expected isolated 0o700 agy dir at {}",
        agy_work_dir.display()
    );
    let agy_accs = b_agy_work["data"]["accounts"].as_array().unwrap();
    assert_eq!(
        agy_accs.len(),
        2,
        "must auto-seed default + standby isolated slot: {b_agy_work}"
    );
    let agy_work_acc = agy_accs.iter().find(|a| a["profileKey"] == "work").unwrap();
    assert_eq!(agy_work_acc["isActive"], false);
    assert_eq!(agy_work_acc["profileIsolationMode"], "ISOLATED_HOME");
    assert_eq!(agy_work_acc["authMethod"], "cli_oauth_pending");

    let (st_agy_sw, b_agy_sw) = send_req(
        &router,
        Method::POST,
        "/api/v1/byos/accounts/switch",
        &tok_a,
        Some(json!({ "providerId": "agy", "accountId": agy_work_acc["id"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(st_agy_sw, StatusCode::OK, "{b_agy_sw}");
    assert_eq!(b_agy_sw["data"]["profileIsolationMode"], "ISOLATED_HOME");
    assert_eq!(b_agy_sw["data"]["authStatus"], "needs_auth");
    let expected_agy_cmd =
        bot_fleet::format_scoped_login_command_for_tenant("tenant-a", "agy", "work");
    assert!(
        b_agy_sw["data"]["loginCommand"]
            .as_str()
            .unwrap()
            .contains(&expected_agy_cmd),
        "expected tenant-scoped loginCommand '{expected_agy_cmd}', got: {b_agy_sw}"
    );

    if let Some(h) = orig_home {
        std::env::set_var("HOME", h);
    } else {
        std::env::remove_var("HOME");
    }
    if let Some(p) = orig_path {
        std::env::set_var("PATH", p);
    } else {
        std::env::remove_var("PATH");
    }
}

#[test]
fn v38_migration_upgrades_multi_account_v37_db_without_unique_violation() {
    let conn = rusqlite::Connection::open_in_memory().expect("in-memory sqlite");
    conn.execute_batch(
        "CREATE TABLE byos_accounts (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            account_label TEXT NOT NULL,
            auth_method TEXT NOT NULL,
            credential_ref TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 0,
            switch_policy TEXT NOT NULL DEFAULT 'manual_only',
            cooldown_until INTEGER,
            last_error_code TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        INSERT INTO byos_accounts VALUES
            ('acc-same-001', 'tenant-a', 'claude', 'Primary', 'cli_oauth', 'cli://claude/1', 1, 'manual_only', NULL, NULL, 100, 100),
            ('acc-same-002', 'tenant-a', 'claude', 'Work', 'cli_oauth', 'cli://claude/2', 0, 'manual_only', NULL, NULL, 200, 200),
            ('acc-same-003', 'tenant-a', 'claude', 'Backup', 'cli_oauth', 'cli://claude/3', 0, 'manual_only', NULL, NULL, 300, 300);",
    )
    .expect("seed v37 multi-account rows");

    conn.execute_batch(spec_registry::pool::V38_MIGRATION_SQL)
        .expect("V38 migration must upgrade multi-account V37 DB without UNIQUE constraint error");

    let mut stmt = conn
        .prepare("SELECT id, profile_key, is_active FROM byos_accounts ORDER BY created_at ASC")
        .unwrap();
    let rows: Vec<(String, String, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].1, "default");
    assert_eq!(rows[0].2, 1);
    assert!(rows[1].1.starts_with("legacy-"));
    assert!(rows[2].1.starts_with("legacy-"));
    assert_ne!(rows[1].1, rows[2].1);
}
