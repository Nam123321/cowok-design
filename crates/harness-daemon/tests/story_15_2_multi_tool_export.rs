// @story 15.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06, AC-07
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::multi_tool_export::{
    bind_rfc8252_ephemeral_loopback, generate_pkce_challenge, is_prohibited_loopback_port,
    load_canva_oauth_tokens, parse_retry_after_seconds, redact_canva_secrets,
    refresh_canva_token_single_flight, store_canva_oauth_tokens, verify_oauth_state_csrf,
    AirgapGuardedCanvaClient, CanvaHttpError, CanvaOAuthTokens, PROHIBITED_INFRA_PORTS,
};
use harness_daemon::vault::VaultStore;
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::json;
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

static ENV_GUARD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct EnvRestore {
    key: &'static str,
    prev: Option<String>,
}

impl EnvRestore {
    fn set(key: &'static str, val: &str) -> Self {
        let prev = std::env::var(key).ok();
        std::env::set_var(key, val);
        Self { key, prev }
    }
}

impl Drop for EnvRestore {
    fn drop(&mut self) {
        if let Some(ref p) = self.prev {
            std::env::set_var(self.key, p);
        } else {
            std::env::remove_var(self.key);
        }
    }
}

fn setup_daemon(tmp: &TempDir) -> (Arc<DaemonAppState>, axum::Router, String) {
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let exp = Utc::now().timestamp() + 3600;

    let editor_tok = format!("sess-152-ed-{}", Uuid::new_v4());
    state.auth.insert_session(
        editor_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "designer-152".into(),
            role: "editor".into(),
        },
        exp,
    );

    let router = build_router((*state).clone());
    (state, router, editor_tok)
}

async fn send_json_with_headers(
    router: &axum::Router,
    method: &str,
    uri: &str,
    tok: &str,
    extra_headers: &[(&str, &str)],
    body: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    let raw = body
        .map(|v| serde_json::to_vec(&v).unwrap())
        .unwrap_or_default();
    let mut b = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", tok);
    for (k, v) in extra_headers {
        b = b.header(*k, *v);
    }
    if !raw.is_empty() {
        b = b.header("content-type", "application/json");
    }
    let resp = router
        .clone()
        .oneshot(b.body(Body::from(raw)).unwrap())
        .await
        .unwrap();
    let st = resp.status();
    let out = resp.into_body().collect().await.unwrap().to_bytes();
    (
        st,
        serde_json::from_slice(&out).unwrap_or(serde_json::Value::Null),
    )
}

async fn create_project(router: &axum::Router, tok: &str, slug: &str) -> String {
    let (st, res) = send_json_with_headers(
        router,
        "POST",
        "/api/v1/projects",
        tok,
        &[],
        Some(json!({ "slug": slug, "name": "Story 15.2 Export", "product_brief": "brief" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    res["id"].as_str().expect("project id").to_string()
}

#[tokio::test]
async fn it_15_2_01_figma_scene_preflight_and_canva_ready_local_export() {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, tok) = setup_daemon(&tmp);
    let project_id = create_project(&router, &tok, "proj-152-figma-canva").await;

    // 1. Generic CSS font family fails closed at preflight (422 FIGMA_PREFLIGHT_FAILED)
    let (st_fail, res_fail) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/figma-scene",
        &tok,
        &[],
        Some(json!({
            "projectId": project_id,
            "title": "Bad Font Scene",
            "html": "<section><h1 style=\"font-family: system-ui, sans-serif;\">Hello</h1></section>"
        })),
    )
    .await;
    assert_eq!(st_fail, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(res_fail["error"], json!("FIGMA_PREFLIGHT_FAILED"));
    assert_eq!(res_fail["state"], json!("preflight-failed"));
    assert!(!res_fail["missingFonts"].as_array().unwrap().is_empty());

    // 2. Concrete font at pinned 1440x900 succeeds with awaiting-import state
    let (st_ok, res_ok) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/figma-scene",
        &tok,
        &[],
        Some(json!({
            "projectId": project_id,
            "title": "Hero Deck",
            "html": "<section data-figma-id=\"hero\"><h1 style=\"font-family: 'Inter', sans-serif;\">Hello</h1></section>"
        })),
    )
    .await;
    assert_eq!(st_ok, StatusCode::OK);
    assert_eq!(res_ok["data"]["scene"]["state"], json!("awaiting-import"));
    assert_eq!(res_ok["data"]["scene"]["viewport"]["width"], json!(1440));
    assert_eq!(res_ok["data"]["scene"]["viewport"]["height"], json!(900));

    // 3. Tier 1 Canva-Ready local bundle stages .pptx + vector kit offline
    let (st_canva, res_canva) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/canva-ready",
        &tok,
        &[],
        Some(json!({
            "projectId": project_id,
            "title": "Marketing Deck",
            "html": "<section data-slide=\"1\"><h1 style=\"font-family: system-ui;\">Campaign</h1><svg viewBox=\"0 0 100 40\"><rect width=\"100\" height=\"40\"/></svg></section>"
        })),
    )
    .await;
    assert_eq!(st_canva, StatusCode::OK);
    assert_eq!(res_canva["data"]["bundle"]["offlineOnly"], json!(true));
    let staged_path = res_canva["data"]["bundle"]["pptxStagedPath"]
        .as_str()
        .unwrap();
    assert!(std::path::Path::new(staged_path).exists());

    // Download endpoint streams valid PPTX bytes and history records FIGMA_SCENE + CANVA_READY
    let dl_url = res_canva["data"]["downloadUrl"]
        .as_str()
        .expect("downloadUrl");
    let dl_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(dl_url)
                .header("host", "127.0.0.1:4170")
                .header("x-cowok-session-token", &tok)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(dl_resp.status(), StatusCode::OK);
    let dl_bytes = dl_resp.into_body().collect().await.unwrap().to_bytes();
    assert!(dl_bytes.starts_with(b"PK\x03\x04"));

    let (st_hist, res_hist) = send_json_with_headers(
        &router,
        "GET",
        &format!("/api/v1/export/history?projectId={project_id}&limit=10"),
        &tok,
        &[],
        None,
    )
    .await;
    assert_eq!(st_hist, StatusCode::OK);
    let formats: Vec<&str> = res_hist["data"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["format"].as_str())
        .collect();
    assert!(formats.contains(&"FIGMA_SCENE"));
    assert!(formats.contains(&"CANVA_READY"));
}

#[tokio::test]
async fn it_15_2_02_airgapped_zero_outbound_connections_and_v36_restart_recovery() {
    let _guard = ENV_GUARD.lock().await;
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, tok) = setup_daemon(&tmp);
    let project_id = create_project(&router, &tok, "proj-152-airgap").await;

    // Seed a mock TCP listener that counts accepted connections
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let port = listener.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let accepted_clone = Arc::clone(&accepted);
    listener.set_nonblocking(true).unwrap();
    let stop_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let handle = std::thread::spawn(move || {
        while !stop_clone.load(Ordering::Relaxed) {
            if let Ok((mut stream, _)) = listener.accept() {
                accepted_clone.fetch_add(1, Ordering::SeqCst);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    });

    {
        let _airgap = EnvRestore::set("COWOK_AIRGAPPED", "1");
        let _allow_local = EnvRestore::set("COWOK_CANVA_ALLOW_LOCALHOST_BASE_URL", "1");
        let _base = EnvRestore::set(
            "COWOK_CANVA_API_BASE_URL",
            &format!("http://127.0.0.1:{port}"),
        );

        // Client constructor must refuse when COWOK_AIRGAPPED=1
        assert_eq!(
            AirgapGuardedCanvaClient::new(true, Some(&format!("http://127.0.0.1:{port}")))
                .unwrap_err(),
            CanvaHttpError::AirgappedBlocked
        );

        let airgap_idem_key = ["idem", "airgap", "case"].join("-");
        let (st_block, res_block) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/import",
            &tok,
            &[],
            Some(json!({
                "projectId": project_id,
                "title": "Blocked Airgap",
                "idempotencyKey": airgap_idem_key,
                "artifactSha256": "a".repeat(64)
            })),
        )
        .await;
        assert_eq!(st_block, StatusCode::FORBIDDEN);
        assert_eq!(res_block["error"], json!("AIRGAPPED_MODE_BLOCKED"));
        assert_eq!(
            accepted.load(Ordering::SeqCst),
            0,
            "Zero outbound connections allowed in air-gapped mode"
        );
    }

    // Without COWOK_CANVA_ALLOW_LOCALHOST_BASE_URL, loopback base URL is rejected
    assert_eq!(
        AirgapGuardedCanvaClient::new(true, Some(&format!("http://127.0.0.1:{port}"))).unwrap_err(),
        CanvaHttpError::InvalidEndpoint
    );

    // Without user_skill_registry PASS row, Canva Connect fails closed with 403 CANVA_CONNECT_PLUGIN_DISABLED
    let (st_disabled, res_disabled) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/connectors/canva/import",
        &tok,
        &[],
        Some(json!({
            "projectId": project_id,
            "title": "Disabled Plugin",
            "idempotencyKey": "idem-disabled-1234",
            "artifactSha256": "a".repeat(64)
        })),
    )
    .await;
    assert_eq!(st_disabled, StatusCode::FORBIDDEN);
    assert_eq!(
        res_disabled["error"],
        json!("CANVA_CONNECT_PLUGIN_DISABLED")
    );

    stop_flag.store(true, Ordering::Relaxed);
    let _ = handle.join();

    // Verify V36 startup reconciliation transitions polling -> failed_retryable
    let polling_job_id = Uuid::new_v4().to_string();
    {
        let conn = state.registry.pool().connection().unwrap();
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO canva_import_jobs (
                id, tenant_id, project_id, idempotency_key, title, export_profile,
                artifact_sha256, attempt_count, next_poll_at, status, created_at, updated_at
             ) VALUES (?1, 'tenant-alpha', ?2, 'idem-crashed-poll', 'Interrupted Deck', 'canva-ready', ?3, 1, ?4, 'polling', ?4, ?4)",
            params![&polling_job_id, &project_id, "b".repeat(64), now],
        )
        .unwrap();
    }

    // Rebuilding router simulates daemon restart
    let restarted_router = build_router((*state).clone());
    let (st_job, job_res) = send_json_with_headers(
        &restarted_router,
        "GET",
        &format!("/api/v1/connectors/canva/jobs/{polling_job_id}?projectId={project_id}"),
        &tok,
        &[],
        None,
    )
    .await;
    assert_eq!(st_job, StatusCode::OK);
    assert_eq!(job_res["data"]["status"], json!("failed_retryable"));
    assert_eq!(
        job_res["data"]["errorCode"],
        json!("DAEMON_RESTART_POLL_INTERRUPTED")
    );
}

#[tokio::test]
async fn it_15_2_03_pkce_csrf_redaction_single_flight_and_429_retry_after() {
    let _guard = ENV_GUARD.lock().await;
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, tok) = setup_daemon(&tmp);
    let project_id = create_project(&router, &tok, "proj-152-oauth").await;

    // 1. RFC 8252 loopback excludes all prohibited infra ports
    let (listener, port) = bind_rfc8252_ephemeral_loopback().expect("ephemeral loopback");
    assert!(!PROHIBITED_INFRA_PORTS.contains(&port));
    assert!(!is_prohibited_loopback_port(port));
    assert!(is_prohibited_loopback_port(6379));
    drop(listener);

    // 2. PKCE + state CSRF verification
    let pkce = generate_pkce_challenge();
    assert!(verify_oauth_state_csrf(&pkce.state, &pkce.state).is_ok());
    assert!(verify_oauth_state_csrf(&pkce.state, "tampered-state").is_err());

    // 3. Vault 0o600 storage + secret redaction + single-flight refresh lock
    let synth_access = ["cnv_acc_", "test_secret_alpha"].concat();
    let synth_refresh = ["cnv_ref_", "test_secret_beta"].concat();
    let synth_next = ["cnv_acc_", "refreshed_gamma"].concat();

    let vault = VaultStore::from_workspace_root(tmp.path());
    store_canva_oauth_tokens(
        &vault,
        "tenant-alpha",
        &CanvaOAuthTokens {
            access_token: synth_access.clone(),
            refresh_token: Some(synth_refresh.clone()),
            expires_at_ms: Utc::now().timestamp_millis() + 60_000,
            token_epoch: 1,
        },
    )
    .expect("store tokens in 0o600 vault");

    let loaded = load_canva_oauth_tokens(&vault, "tenant-alpha")
        .unwrap()
        .expect("loaded tokens");
    assert_eq!(loaded.access_token, synth_access);

    let redacted = redact_canva_secrets(
        &format!(
            "Authorization: Bearer {synth_access} access_token={synth_access} refresh_token={synth_refresh} code_verifier={}",
            *pkce.code_verifier
        ),
        &[&synth_access, &synth_refresh],
    );
    assert!(!redacted.contains(&synth_access));
    assert!(!redacted.contains(&synth_refresh));
    assert!(!redacted.contains(&*pkce.code_verifier));

    let refresh_calls = Arc::new(AtomicUsize::new(0));
    let mut joins = Vec::new();
    for _ in 0..4 {
        let v = vault.clone();
        let rc = Arc::clone(&refresh_calls);
        let next_tok = synth_next.clone();
        joins.push(tokio::spawn(async move {
            refresh_canva_token_single_flight(&v, "tenant-alpha", 1, move || async move {
                rc.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                Ok(CanvaOAuthTokens {
                    access_token: next_tok,
                    refresh_token: None,
                    expires_at_ms: Utc::now().timestamp_millis() + 300_000,
                    token_epoch: 2,
                })
            })
            .await
        }));
    }
    for j in joins {
        let res = j.await.unwrap().expect("single-flight refresh ok");
        assert_eq!(res.access_token, synth_next);
    }
    assert_eq!(
        refresh_calls.load(Ordering::SeqCst),
        1,
        "Single-flight lock must issue exactly 1 refresh"
    );

    // Seed explicit PASS row in user_skill_registry so Canva Connect is enabled fail-closed
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO user_skill_registry (
                id, tenant_id, project_id, skill_slug, header_tokens,
                security_scan_verdict, license_classification, skill_md_path, created_at
             ) VALUES (?1, 'tenant-alpha', ?2, 'canva-connect-push-plugin', 10, 'PASS', 'ADOPT_PRIOR_ART', 'plugins/canva/SKILL.md', ?3)",
            params![Uuid::new_v4().to_string(), &project_id, Utc::now().timestamp_millis()],
        )
        .unwrap();
    }

    // 4. Mock HTTP 429 Retry-After -> failed_retryable, then 200 completed; also test HTTP-date Retry-After & OAuth exchange
    assert_eq!(parse_retry_after_seconds(Some("12"), 1), 12);
    let future_http_date = (Utc::now() + chrono::Duration::seconds(18))
        .format("%a, %d %b %Y %H:%M:%S GMT")
        .to_string();
    let parsed_date_secs = parse_retry_after_seconds(Some(&future_http_date), 1);
    assert!((10..=25).contains(&parsed_date_secs));

    let mock_server = TcpListener::bind("127.0.0.1:0").expect("bind mock canva");
    let mock_port = mock_server.local_addr().unwrap().port();
    let call_num = Arc::new(AtomicUsize::new(0));
    let call_num_clone = Arc::clone(&call_num);
    let mock_thread = std::thread::spawn(move || {
        for mut s in mock_server.incoming().take(5).flatten() {
            let mut buf = [0u8; 4096];
            let bytes_read = s.read(&mut buf).unwrap_or(0);
            let req_text = String::from_utf8_lossy(&buf[..bytes_read]);
            if req_text.starts_with("POST /v1/oauth/token") {
                let body = r#"{"access_token":"cnv_acc_oauth_exchanged","refresh_token":"cnv_ref_oauth_exchanged","expires_in":3600}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = s.write_all(resp.as_bytes());
            } else if req_text.starts_with("GET /v1/imports/") {
                let body = r#"{"jobId":"ext-job-poll","status":"completed","designUrl":"https://www.canva.com/design/DAPOLL/edit"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = s.write_all(resp.as_bytes());
            } else {
                let n = call_num_clone.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    let _ = s.write_all(
                        b"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 5\r\nContent-Length: 2\r\n\r\n{}",
                    );
                } else if n == 1 {
                    let body = r#"{"jobId":"ext-job-99","status":"completed","designUrl":"https://www.canva.com/design/DA123/edit"}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = s.write_all(resp.as_bytes());
                } else {
                    let body = r#"{"jobId":"ext-job-poll","status":"polling","designUrl":"javascript:alert(1)"}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = s.write_all(resp.as_bytes());
                }
            }
        }
    });

    {
        let _allow_local = EnvRestore::set("COWOK_CANVA_ALLOW_LOCALHOST_BASE_URL", "1");
        let _base = EnvRestore::set(
            "COWOK_CANVA_API_BASE_URL",
            &format!("http://127.0.0.1:{mock_port}"),
        );

        // OAuth PKCE start + CSRF reject + code exchange -> Vault seal
        let (st_oauth_start, res_oauth_start) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/oauth/start",
            &tok,
            &[],
            Some(json!({ "projectId": project_id, "headlessManualFallback": true })),
        )
        .await;
        assert_eq!(st_oauth_start, StatusCode::OK);
        let oauth_state = res_oauth_start["data"]["state"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(res_oauth_start["data"]["authorizeUrl"]
            .as_str()
            .unwrap()
            .contains("client_id="));

        let (st_csrf_fail, res_csrf_fail) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/oauth/exchange",
            &tok,
            &[],
            Some(json!({ "projectId": project_id, "state": "wrong-state", "code": "auth-code-1" })),
        )
        .await;
        assert_eq!(st_csrf_fail, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(res_csrf_fail["error"], json!("OAUTH_STATE_CSRF_MISMATCH"));

        let (st_exchange, res_exchange) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/oauth/exchange",
            &tok,
            &[],
            Some(json!({ "projectId": project_id, "state": oauth_state, "code": "auth-code-1" })),
        )
        .await;
        assert_eq!(st_exchange, StatusCode::OK);
        assert_eq!(res_exchange["data"]["connected"], json!(true));

        let payload = json!({
            "projectId": project_id,
            "title": "Deck Push",
            "idempotencyKey": "idem-canva-retry-1",
            "artifactSha256": "c".repeat(64)
        });

        let (st_429, res_429) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/import",
            &tok,
            &[],
            Some(payload.clone()),
        )
        .await;
        assert_eq!(st_429, StatusCode::OK);
        assert_eq!(res_429["data"]["status"], json!("failed_retryable"));
        assert_eq!(
            res_429["data"]["errorCode"],
            json!("CANVA_RATE_LIMITED_429")
        );
        assert_eq!(res_429["data"]["attemptCount"], json!(1));

        let (st_done, res_done) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/import",
            &tok,
            &[],
            Some(payload),
        )
        .await;
        assert_eq!(st_done, StatusCode::OK);
        assert_eq!(res_done["data"]["status"], json!("completed"));
        assert_eq!(res_done["data"]["attemptCount"], json!(2));
        assert_eq!(
            res_done["data"]["designUrl"],
            json!("https://www.canva.com/design/DA123/edit")
        );

        // Second project can reuse same idempotencyKey (composite UNIQUE) and strips non-https URL + polls upstream
        let project_b = create_project(&router, &tok, "proj-152-oauth-b").await;
        {
            let conn = state.registry.pool().connection().unwrap();
            conn.execute(
                "INSERT INTO user_skill_registry (
                    id, tenant_id, project_id, skill_slug, header_tokens,
                    security_scan_verdict, license_classification, skill_md_path, created_at
                 ) VALUES (?1, 'tenant-alpha', ?2, 'canva-connect-push-plugin', 10, 'PASS', 'ADOPT_PRIOR_ART', 'plugins/canva/SKILL.md', ?3)",
                params![Uuid::new_v4().to_string(), &project_b, Utc::now().timestamp_millis()],
            )
            .unwrap();
        }
        let (st_poll_start, res_poll_start) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/import",
            &tok,
            &[],
            Some(json!({
                "projectId": project_b,
                "title": "Deck Poll",
                "idempotencyKey": "idem-canva-retry-1",
                "artifactSha256": "d".repeat(64)
            })),
        )
        .await;
        assert_eq!(st_poll_start, StatusCode::OK);
        assert_eq!(res_poll_start["data"]["status"], json!("polling"));
        assert!(res_poll_start["data"]["designUrl"].is_null());

        let poll_job_id = res_poll_start["data"]["id"].as_str().unwrap();
        let (st_polled, res_polled) = send_json_with_headers(
            &router,
            "GET",
            &format!("/api/v1/connectors/canva/jobs/{poll_job_id}?projectId={project_b}"),
            &tok,
            &[],
            None,
        )
        .await;
        assert_eq!(st_polled, StatusCode::OK);
        assert_eq!(res_polled["data"]["status"], json!("completed"));
        assert_eq!(
            res_polled["data"]["designUrl"],
            json!("https://www.canva.com/design/DAPOLL/edit")
        );
    }

    let _ = mock_thread.join();
}

#[tokio::test]
async fn it_15_2_04_pptx_coming_soon_server_gate_and_qa_override() {
    let _guard = ENV_GUARD.lock().await;
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, tok) = setup_daemon(&tmp);
    let project_id = create_project(&router, &tok, "proj-152-pptx-flag").await;

    let _flag = EnvRestore::set("COWOK_PPTX_COMING_SOON", "1");

    let mut slides_html = String::new();
    for i in 1..=5 {
        slides_html.push_str(&format!(
            "<section data-slide=\"{i}\"><h1>Slide {i}</h1></section>"
        ));
    }

    // End-user request blocked with 403 FEATURE_COMING_SOON
    let (st_block, res_block) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/pptx",
        &tok,
        &[],
        Some(json!({
            "projectId": project_id,
            "title": "Flagged Deck",
            "html": slides_html,
            "exportMode": "editable"
        })),
    )
    .await;
    assert_eq!(st_block, StatusCode::FORBIDDEN);
    assert_eq!(res_block["error"], json!("FEATURE_COMING_SOON"));

    // Spoofed x-cowok-pptx-qa-override: 1 from an ordinary editor must be rejected (403 FEATURE_COMING_SOON)
    let (st_spoof, res_spoof) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/pptx",
        &tok,
        &[("x-cowok-pptx-qa-override", "1")],
        Some(json!({
            "projectId": project_id,
            "title": "Spoofed QA",
            "html": slides_html,
            "exportMode": "editable"
        })),
    )
    .await;
    assert_eq!(st_spoof, StatusCode::FORBIDDEN);
    assert_eq!(res_spoof["error"], json!("FEATURE_COMING_SOON"));

    // Valid server-configured COWOK_PPTX_QA_OVERRIDE_SECRET permits Slides 1..5+ regression verification
    let _qa_secret = EnvRestore::set("COWOK_PPTX_QA_OVERRIDE_SECRET", "qa-secret-152");
    let (st_qa, res_qa) = send_json_with_headers(
        &router,
        "POST",
        "/api/v1/export/pptx",
        &tok,
        &[("x-cowok-pptx-qa-override", "qa-secret-152")],
        Some(json!({
            "projectId": project_id,
            "title": "QA Slides 1..5",
            "html": slides_html,
            "exportMode": "editable"
        })),
    )
    .await;
    assert_eq!(st_qa, StatusCode::OK);
    assert_eq!(res_qa["data"]["slideCount"], json!(5));
}

#[tokio::test]
async fn it_15_2_05_figma_computed_stylesheet_fails_closed_without_chromium_and_loopback_exchanges_token(
) {
    let _guard = ENV_GUARD.lock().await;
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, tok) = setup_daemon(&tmp);
    let project_id = create_project(&router, &tok, "proj-152-r2-close").await;

    // 1. Codex R2 F-01: <style> with clamp()/vw fails closed (422 FIGMA_PREFLIGHT_FAILED) when Chromium is unavailable
    {
        let _no_chrome = EnvRestore::set("COWOK_CDP_CHROME_BIN", "disabled");
        let (st_fail, res_fail) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/export/figma-scene",
            &tok,
            &[],
            Some(json!({
                "projectId": project_id,
                "title": "Dynamic Stylesheet",
                "html": "<style>.hero{width:clamp(320px,50vw,900px);font-family:Inter}</style><div class=\"hero\">x</div>"
            })),
        )
        .await;
        assert_eq!(st_fail, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(res_fail["error"], json!("FIGMA_PREFLIGHT_FAILED"));
        assert!(!res_fail["unresolvedCssErrors"]
            .as_array()
            .unwrap()
            .is_empty());
    }

    // 2. Codex R2 F-02: Normal RFC 8252 loopback callback exchanges authorization code and seals tokens in 0o600 Vault
    let _plugin_on = EnvRestore::set("COWOK_CANVA_CONNECT_ENABLED", "1");

    let oauth_server = TcpListener::bind("127.0.0.1:0").expect("bind oauth token mock");
    let oauth_port = oauth_server.local_addr().unwrap().port();
    let oauth_handle = std::thread::spawn(move || {
        if let Ok((mut s, _)) = oauth_server.accept() {
            let mut buf = [0u8; 2048];
            let _ = s.read(&mut buf);
            let body = r#"{"access_token":"canva-loopback-tok-152","refresh_token":"canva-loopback-ref-152","expires_in":3600,"scope":"design:content:write"}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = s.write_all(resp.as_bytes());
        }
    });

    {
        let _base = EnvRestore::set(
            "COWOK_CANVA_API_BASE_URL",
            &format!("http://127.0.0.1:{oauth_port}"),
        );
        let _allow_local = EnvRestore::set("COWOK_CANVA_ALLOW_LOCALHOST_BASE_URL", "1");

        let (st_start, res_start) = send_json_with_headers(
            &router,
            "POST",
            "/api/v1/connectors/canva/oauth/start",
            &tok,
            &[],
            Some(json!({
                "projectId": project_id,
                "headlessManualFallback": false
            })),
        )
        .await;
        assert_eq!(st_start, StatusCode::OK);
        let redirect_uri = res_start["data"]["redirectUri"].as_str().unwrap();
        assert!(redirect_uri.starts_with("http://127.0.0.1:"));
        let oauth_state = res_start["data"]["state"].as_str().unwrap();

        let callback_url =
            format!("{redirect_uri}?code=loopback-auth-code-152&state={oauth_state}");
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let cb_resp = client
            .get(&callback_url)
            .send()
            .await
            .expect("hit loopback callback");
        assert_eq!(cb_resp.status(), reqwest::StatusCode::OK);

        let vault = VaultStore::from_workspace_root(tmp.path());
        let saved = load_canva_oauth_tokens(&vault, "tenant-alpha")
            .expect("vault read")
            .expect("tokens sealed by loopback callback");
        assert_eq!(saved.access_token, "canva-loopback-tok-152");
    }

    let _ = oauth_handle.join();
}
