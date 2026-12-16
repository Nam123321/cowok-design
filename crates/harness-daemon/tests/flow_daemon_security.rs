// @story 04.1
// @cover AC-01, AC-03, AC-04, AC-05, AC-06, AC-07, AC-08
use std::os::unix::fs::PermissionsExt;
use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use base64::{engine::general_purpose::STANDARD as B64_STD, Engine as _};
use chrono::Utc;
use harness_daemon::{
    daemon_auth::FlowPrincipal, read_daemon_lock, routes::hmac_sha256, DaemonConfig, DaemonServer,
};
use http_body_util::BodyExt;
use rusqlite::params;
use sha2::{Digest, Sha256};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

async fn send_req(
    router: &axum::Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body_bytes: Vec<u8>,
) -> (StatusCode, serde_json::Value) {
    let mut b = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        b = b.header(*k, *v);
    }
    if !body_bytes.is_empty() {
        b = b.header("content-type", "application/json");
    }
    let req = b.body(Body::from(body_bytes)).expect("req");
    let resp = router.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let val = if bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_else(|_| {
            serde_json::Value::String(String::from_utf8_lossy(&bytes).into_owned())
        })
    };
    (status, val)
}

#[tokio::test]
async fn sec_daemon_01_to_05_dual_ingress_hmac_v2_replay_roles_and_redacted_health() {
    let tmp = TempDir::new().expect("tmp");
    let canon_root = tmp.path().canonicalize().expect("canon");
    let db_path = canon_root.join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("wal");
    let project_id = Uuid::new_v4().to_string();
    pool.connection()
        .expect("conn")
        .execute(
            "INSERT INTO projects (id, tenant_id, slug, name, product_brief, workspace_root, created_at, updated_at) \
             VALUES (?1, 'local-default', 'sec-proj', 'Sec Proj', 'Brief', '.', 1700000000000, 1700000000000)",
            params![project_id],
        )
        .expect("seed");

    let registry = Arc::new(SpecRegistry::new(pool));
    let cfg = DaemonConfig {
        host: "127.0.0.1".into(),
        preferred_port: 0,
        workspace_root: canon_root.clone(),
    };
    let server = DaemonServer::bind_loopback(&cfg, registry).expect("bind");
    let router = server.router();

    // SEC-DAEMON-01: .cowok-design is 0700 and daemon.lock is 0600
    let dir_mode = std::fs::metadata(canon_root.join(".cowok-design"))
        .expect("meta")
        .permissions()
        .mode()
        & 0o777;
    let lock_mode = std::fs::metadata(canon_root.join(".cowok-design/daemon.lock"))
        .expect("meta")
        .permissions()
        .mode()
        & 0o777;
    assert_eq!(dir_mode, 0o700);
    assert_eq!(lock_mode, 0o600);

    // SEC-DAEMON-02: /api/v1/health exposes schema_version=6, NEVER daemon_nonce or hmac_key_hex
    let lock = read_daemon_lock(&canon_root).expect("lock");
    let bound_host = format!("127.0.0.1:{}", lock.port);

    // Missing Host or cross-port Host MUST fail closed with 403 ORIGIN_REJECTED
    let (missing_host_st, missing_host_json) =
        send_req(&router, "GET", "/api/v1/health", &[], vec![]).await;
    assert_eq!(missing_host_st, StatusCode::FORBIDDEN);
    assert_eq!(missing_host_json["code"], "ORIGIN_REJECTED");

    let cross_port = if lock.port == 9999 { 9998 } else { 9999 };
    let cross_host = format!("127.0.0.1:{cross_port}");
    let (cross_port_st, cross_port_json) = send_req(
        &router,
        "GET",
        "/api/v1/health",
        &[("host", cross_host.as_str())],
        vec![],
    )
    .await;
    assert_eq!(cross_port_st, StatusCode::FORBIDDEN);
    assert_eq!(cross_port_json["code"], "ORIGIN_REJECTED");

    let (h_st, h_json) = send_req(
        &router,
        "GET",
        "/api/v1/health",
        &[("host", bound_host.as_str())],
        vec![],
    )
    .await;
    assert_eq!(h_st, StatusCode::OK);
    assert_eq!(
        h_json["schema_version"],
        harness_daemon::lockfile::CURRENT_SCHEMA_VERSION
    );
    assert!(h_json.get("hmac_key_hex").is_none());
    assert!(h_json.get("daemon_nonce").is_none());

    let snap_uri = format!("/api/v1/projects/{project_id}/flow/snapshot");
    let nodes_uri = format!("/api/v1/projects/{project_id}/flow/nodes");

    // SEC-DAEMON-03: Unauthenticated flow call rejected with 401 UNAUTHENTICATED; DNS rebinding Host rejected 403
    let (u_st, u_json) = send_req(
        &router,
        "GET",
        &snap_uri,
        &[("host", bound_host.as_str())],
        vec![],
    )
    .await;
    assert_eq!(u_st, StatusCode::UNAUTHORIZED);
    assert_eq!(u_json["code"], "UNAUTHENTICATED");

    let (evil_st, _) = send_req(
        &router,
        "GET",
        &snap_uri,
        &[("host", "evil.example.com")],
        vec![],
    )
    .await;
    assert_eq!(evil_st, StatusCode::FORBIDDEN);

    // SEC-DAEMON-04: Unauthenticated caller cannot mint editor token; cross-port caller cannot mint even with daemon_nonce
    let editor_body = serde_json::to_vec(&serde_json::json!({ "role": "editor" })).unwrap();
    let (unauth_ed_st, unauth_ed_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", bound_host.as_str()),
            ("sec-fetch-site", "same-origin"),
        ],
        editor_body.clone(),
    )
    .await;
    assert_eq!(unauth_ed_st, StatusCode::FORBIDDEN);
    assert_eq!(unauth_ed_json["code"], "INSUFFICIENT_ROLE");

    let (cross_ed_st, cross_ed_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", cross_host.as_str()),
            ("sec-fetch-site", "same-origin"),
            ("x-cowok-daemon-nonce", lock.daemon_nonce.as_str()),
        ],
        editor_body.clone(),
    )
    .await;
    assert_eq!(cross_ed_st, StatusCode::FORBIDDEN);
    assert_eq!(cross_ed_json["code"], "ORIGIN_REJECTED");

    let (nonce_ed_st, nonce_ed_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", bound_host.as_str()),
            ("sec-fetch-site", "same-origin"),
            ("x-cowok-daemon-nonce", lock.daemon_nonce.as_str()),
        ],
        editor_body,
    )
    .await;
    assert_eq!(nonce_ed_st, StatusCode::OK);
    assert_eq!(nonce_ed_json["role"], "editor");

    // Local-session viewer token works for GET; viewer role blocked from POST (403 INSUFFICIENT_ROLE)
    let viewer_body = serde_json::to_vec(&serde_json::json!({ "role": "viewer" })).unwrap();
    let (s_st, s_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", bound_host.as_str()),
            ("sec-fetch-site", "same-origin"),
        ],
        viewer_body,
    )
    .await;
    assert_eq!(s_st, StatusCode::OK);
    let sess_tok = s_json["sessionToken"].as_str().expect("token").to_string();

    let (vg_st, _) = send_req(
        &router,
        "GET",
        &snap_uri,
        &[
            ("host", bound_host.as_str()),
            ("x-cowok-session-token", &sess_tok),
        ],
        vec![],
    )
    .await;
    assert_eq!(vg_st, StatusCode::OK);

    let create_body = serde_json::to_vec(&serde_json::json!({
        "screenKey": "home",
        "title": "Home"
    }))
    .unwrap();
    let (vp_st, vp_json) = send_req(
        &router,
        "POST",
        &nodes_uri,
        &[
            ("host", bound_host.as_str()),
            ("x-cowok-session-token", &sess_tok),
        ],
        create_body.clone(),
    )
    .await;
    assert_eq!(vp_st, StatusCode::FORBIDDEN);
    assert_eq!(vp_json["code"], "INSUFFICIENT_ROLE");

    // SEC-DAEMON-05: Canonical 8-field HMAC-SHA256 v2 succeeds once and rejects replay nonce!
    let key_bytes: Vec<u8> = (0..lock.hmac_key_hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&lock.hmac_key_hex[i..i + 2], 16).unwrap())
        .collect();
    let ts = Utc::now().timestamp().to_string();
    let req_nonce = Uuid::new_v4().to_string();
    let principal_b64 = B64_STD.encode(
        serde_json::to_vec(&FlowPrincipal {
            tenant_id: "local-default".into(),
            user_id: "bff-proxy".into(),
            role: "editor".into(),
        })
        .unwrap(),
    );
    let body_sha = format!("{:x}", Sha256::digest(&create_body));
    let canonical = format!(
        "{}\n{}\n{}\nPOST\n{}\n\n{}\n{}",
        lock.daemon_nonce, ts, req_nonce, nodes_uri, principal_b64, body_sha
    );
    let sig_hex: String = hmac_sha256(&key_bytes, canonical.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();

    let hmac_headers = [
        ("host", bound_host.as_str()),
        ("x-cowok-hmac-sig", sig_hex.as_str()),
        ("x-cowok-timestamp", ts.as_str()),
        ("x-cowok-nonce", req_nonce.as_str()),
        ("x-cowok-principal", principal_b64.as_str()),
    ];
    let (ok_st, ok_json) = send_req(
        &router,
        "POST",
        &nodes_uri,
        &hmac_headers,
        create_body.clone(),
    )
    .await;
    assert_eq!(ok_st, StatusCode::CREATED);
    assert_eq!(ok_json["screenKey"], "home");

    let (rep_st, rep_json) =
        send_req(&router, "POST", &nodes_uri, &hmac_headers, create_body).await;
    assert_eq!(rep_st, StatusCode::UNAUTHORIZED);
    assert_eq!(rep_json["code"], "UNAUTHENTICATED");
}

#[tokio::test]
async fn sec_legacy_ingress_fail_closed_and_verified_hmac_v2() {
    let tmp = TempDir::new().expect("tmp");
    let canon_root = tmp.path().canonicalize().expect("canon");
    let db_path = canon_root.join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("wal");
    let project_id = Uuid::new_v4().to_string();
    pool.connection()
        .expect("conn")
        .execute(
            "INSERT INTO projects (id, tenant_id, slug, name, product_brief, workspace_root, created_at, updated_at) \
             VALUES (?1, 'local-default', 'legacy-sec', 'Legacy Sec', 'Brief', '.', 1700000000000, 1700000000000)",
            params![project_id],
        )
        .expect("seed");

    let registry = Arc::new(SpecRegistry::new(pool));
    let cfg = DaemonConfig {
        host: "127.0.0.1".into(),
        preferred_port: 0,
        workspace_root: canon_root.clone(),
    };
    let server = DaemonServer::bind_loopback(&cfg, registry).expect("bind");
    let router = server.router();
    let lock = read_daemon_lock(&canon_root).expect("lock");
    let bound_host = format!("127.0.0.1:{}", lock.port);

    let specs_uri = format!("/api/v1/projects/{project_id}/specs");
    let spec_put_uri = format!("/api/v1/projects/{project_id}/specs/product-brief");
    let promote_uri = format!("/api/v1/projects/{project_id}/promote");
    let path_token_uri = format!("/api/v1/projects/{project_id}/path-token");
    let patch_uri = format!("/api/v1/projects/{project_id}/surgical-patch");

    // 1. All protected legacy ingress routes MUST fail closed (401/403) without auth
    for (method, uri, body) in [
        ("GET", specs_uri.as_str(), vec![]),
        ("PUT", spec_put_uri.as_str(), b"{}".to_vec()),
        ("POST", promote_uri.as_str(), b"{}".to_vec()),
        ("POST", path_token_uri.as_str(), b"{}".to_vec()),
        ("POST", patch_uri.as_str(), b"{}".to_vec()),
    ] {
        let (st, _) = send_req(
            &router,
            method,
            uri,
            &[("host", bound_host.as_str())],
            body.clone(),
        )
        .await;
        assert!(
            st == StatusCode::UNAUTHORIZED || st == StatusCode::FORBIDDEN,
            "Expected fail-closed 401/403 on unauthenticated {method} {uri}, got {st}"
        );

        // Spoofed header / bogus HMAC must also fail closed
        let (spoof_st, _) = send_req(
            &router,
            method,
            uri,
            &[
                ("host", bound_host.as_str()),
                ("x-cowok-actor-id", "attacker"),
                ("x-cowok-hmac-sig", "0000"),
                ("x-cowok-timestamp", "1700000000"),
                ("x-cowok-nonce", "bad-nonce"),
            ],
            body,
        )
        .await;
        assert!(
            spoof_st == StatusCode::UNAUTHORIZED || spoof_st == StatusCode::FORBIDDEN,
            "Expected fail-closed 401/403 on spoofed {method} {uri}, got {spoof_st}"
        );
    }

    // 2. Valid Canonical 8-field HMAC-SHA256 v2 succeeds on legacy ingress
    let key_bytes: Vec<u8> = (0..lock.hmac_key_hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&lock.hmac_key_hex[i..i + 2], 16).unwrap())
        .collect();
    let ts = Utc::now().timestamp().to_string();
    let req_nonce = Uuid::new_v4().to_string();
    let principal_b64 = B64_STD.encode(
        serde_json::to_vec(&FlowPrincipal {
            tenant_id: "local-default".into(),
            user_id: "bff-proxy".into(),
            role: "editor".into(),
        })
        .unwrap(),
    );
    let body_sha = format!("{:x}", Sha256::digest(b""));
    let canonical = format!(
        "{}\n{}\n{}\nGET\n{}\n\n{}\n{}",
        lock.daemon_nonce, ts, req_nonce, specs_uri, principal_b64, body_sha
    );
    let sig_hex: String = hmac_sha256(&key_bytes, canonical.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let (ok_st, ok_json) = send_req(
        &router,
        "GET",
        &specs_uri,
        &[
            ("host", bound_host.as_str()),
            ("x-cowok-hmac-sig", sig_hex.as_str()),
            ("x-cowok-timestamp", ts.as_str()),
            ("x-cowok-nonce", req_nonce.as_str()),
            ("x-cowok-principal", principal_b64.as_str()),
        ],
        vec![],
    )
    .await;
    assert_eq!(ok_st, StatusCode::OK);
    assert_eq!(ok_json["project_id"], project_id);
}

#[tokio::test]
async fn v8_sessions_and_replay_nonces_persist_across_auth_state_restart() {
    use harness_daemon::daemon_auth::DaemonAuthState;

    let tmp = TempDir::new().expect("tempdir");
    let root = tmp.path().to_path_buf();
    let cowok_dir = root.join(".cowok-design");
    std::fs::create_dir_all(&cowok_dir).expect("mkdir .cowok-design");
    let canon_root = root.canonicalize().expect("canon");

    let db_path = canon_root
        .join(".cowok-design")
        .join("cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("pool");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let cfg = DaemonConfig {
        host: "127.0.0.1".into(),
        preferred_port: 0,
        workspace_root: canon_root.clone(),
    };
    let _server = DaemonServer::bind_loopback(&cfg, registry).expect("bind");
    let lock = read_daemon_lock(&canon_root).expect("lock");

    let token = format!("tok_restart_{}", Uuid::new_v4());
    let nonce = format!("nonce_restart_{}", Uuid::new_v4());
    let principal = FlowPrincipal {
        tenant_id: "tenant-v8".into(),
        user_id: "u-v8".into(),
        role: "editor".into(),
    };
    let expires_at = Utc::now().timestamp() + 600;

    {
        let auth_before =
            DaemonAuthState::from_lock_info_with_pool(&lock, Some(pool.clone())).expect("auth1");
        auth_before.insert_session(token.clone(), principal.clone(), expires_at);
        assert!(
            auth_before.record_nonce_once(&nonce),
            "fresh nonce must be accepted first time"
        );
        assert!(
            !auth_before.record_nonce_once(&nonce),
            "replayed nonce must be rejected within same instance"
        );
    }

    // Verify raw session token is never stored plaintext in daemon_sessions
    {
        let conn = pool.connection().expect("conn");
        let expected_sha = format!("{:x}", Sha256::digest(token.as_bytes()));
        let stored: (String, String) = conn
            .query_row(
                "SELECT token_sha256, tenant_id FROM daemon_sessions WHERE token_sha256 = ?1",
                params![expected_sha],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("session row");
        assert_ne!(stored.0, token);
        assert_eq!(stored.1, "tenant-v8");
    }

    // Simulate daemon restart: brand-new DaemonAuthState with empty in-memory maps backed by same SqlitePool
    let auth_after = DaemonAuthState::from_lock_info_with_pool(&lock, Some(pool)).expect("auth2");
    let restored = auth_after
        .get_valid_session(&token)
        .expect("session must survive restart via SQLite V8 daemon_sessions");
    assert_eq!(restored.tenant_id, "tenant-v8");
    assert_eq!(restored.user_id, "u-v8");
    assert_eq!(restored.role, "editor");
    assert!(
        !auth_after.record_nonce_once(&nonce),
        "nonce seen before restart must still be rejected via SQLite V8 daemon_replay_nonces"
    );
}

#[tokio::test]
async fn doctor_legacy_and_v1_alias_return_cli_matrix_when_authenticated() {
    use harness_daemon::routes::legacy_router::wrap_with_standalone_parity;
    use harness_daemon::routes::{build_router, DaemonAppState};
    use harness_daemon::static_spa::StaticSpaHandler;

    let tmp = TempDir::new().expect("tmp");
    let canon_root = tmp.path().canonicalize().expect("canon");
    let db_path = canon_root.join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 4170);
    let router = wrap_with_standalone_parity(
        build_router(state.clone()),
        state,
        StaticSpaHandler::embedded_fallback(),
    );
    let bound_host = "127.0.0.1:4170";

    // Unauthenticated call must fail closed (401)
    let (unauth_st, _) = send_req(
        &router,
        "GET",
        "/api/doctor",
        &[("host", bound_host)],
        vec![],
    )
    .await;
    assert_eq!(unauth_st, StatusCode::UNAUTHORIZED);

    // Mint viewer local-session token
    let viewer_body = serde_json::to_vec(&serde_json::json!({ "role": "viewer" })).unwrap();
    let (s_st, s_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[("host", bound_host), ("sec-fetch-site", "same-origin")],
        viewer_body,
    )
    .await;
    assert_eq!(s_st, StatusCode::OK);
    let sess_tok = s_json["sessionToken"].as_str().expect("token").to_string();

    for path in ["/api/doctor", "/api/v1/doctor"] {
        let (st, body) = send_req(
            &router,
            "GET",
            path,
            &[
                ("host", bound_host),
                ("x-cowok-session-token", sess_tok.as_str()),
            ],
            vec![],
        )
        .await;
        assert_eq!(st, StatusCode::OK, "expected 200 for {path}, got {body}");
        assert!(
            body["clis"].is_array() || body["data"]["clis"].is_array(),
            "expected clis array in response for {path}: {body}"
        );
    }
}

#[tokio::test]
async fn decision_config_unlock_requires_human_workbench_session_and_rejects_plain_local_session() {
    use harness_daemon::routes::legacy_router::wrap_with_standalone_parity;
    use harness_daemon::routes::{build_router, DaemonAppState};
    use harness_daemon::static_spa::StaticSpaHandler;
    use harness_daemon::vault::VaultStore;

    let tmp = TempDir::new().expect("tmp");
    let canon_root = tmp.path().canonicalize().expect("canon");
    let db_path = canon_root.join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 4170);
    let daemon_nonce = state.auth.daemon_nonce.clone();
    let router = wrap_with_standalone_parity(
        build_router(state.clone()),
        state,
        StaticSpaHandler::embedded_fallback(),
    );
    let bound_host = "127.0.0.1:4170";

    // Mint plain editor local-session token (daemon.lock nonce only, NOT HumanWorkbenchSession)
    let editor_body = serde_json::to_vec(&serde_json::json!({ "role": "editor" })).unwrap();
    let (ls_st, ls_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", bound_host),
            ("sec-fetch-site", "same-origin"),
            ("x-cowok-daemon-nonce", daemon_nonce.as_str()),
        ],
        editor_body.clone(),
    )
    .await;
    assert_eq!(ls_st, StatusCode::OK);
    let local_tok = ls_json["sessionToken"]
        .as_str()
        .expect("local token")
        .to_string();

    let unlock_body = serde_json::to_vec(&serde_json::json!({
        "decisionMode": "third_party_allowed",
        "selectedDecisionModel": "gemini_decision_1"
    }))
    .unwrap();

    // Plain local-session MUST fail closed (403 HUMAN_APPROVAL_REQUIRED)
    let (denied_st, denied_json) = send_req(
        &router,
        "PUT",
        "/api/v1/decision/config",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        unlock_body.clone(),
    )
    .await;
    assert_eq!(denied_st, StatusCode::FORBIDDEN);
    assert_eq!(denied_json["error"]["code"], "HUMAN_APPROVAL_REQUIRED");

    // Mint real HumanWorkbenchSession using out-of-workspace workbench_human_secret
    let wb_secret = VaultStore::from_workspace_root(&canon_root)
        .load_or_init_workbench_human_secret()
        .expect("init workbench secret");
    let (wb_st, wb_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/workbench-session",
        &[
            ("host", bound_host),
            ("x-cowok-workbench-secret", wb_secret.as_str()),
        ],
        editor_body,
    )
    .await;
    assert_eq!(wb_st, StatusCode::OK);
    let human_tok = wb_json["sessionToken"]
        .as_str()
        .expect("human token")
        .to_string();

    // Decision config unlock MUST succeed with X-Cowok-Human-Session
    let (ok_st, ok_json) = send_req(
        &router,
        "PUT",
        "/api/v1/decision/config",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
            ("x-cowok-human-session", human_tok.as_str()),
        ],
        unlock_body,
    )
    .await;
    assert_eq!(
        ok_st,
        StatusCode::OK,
        "expected 200 with human session, got {ok_json}"
    );
    assert_eq!(ok_json["data"]["decisionMode"], "third_party_allowed");
    assert_eq!(
        ok_json["data"]["selectedDecisionModel"],
        "gemini_decision_1"
    );
}

#[tokio::test]
async fn project_inputs_upload_saves_to_cowok_inputs_and_blocks_traversal() {
    use harness_daemon::routes::legacy_router::wrap_with_standalone_parity;
    use harness_daemon::routes::{build_router, DaemonAppState};
    use harness_daemon::static_spa::StaticSpaHandler;

    let tmp = TempDir::new().expect("tmp");
    let canon_root = tmp.path().canonicalize().expect("canon");
    let db_path = canon_root.join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &canon_root)).expect("wal");
    let project_id = Uuid::new_v4().to_string();
    pool.connection()
        .expect("conn")
        .execute(
            "INSERT INTO projects (id, tenant_id, slug, name, product_brief, workspace_root, created_at, updated_at) \
             VALUES (?1, 'local-default', 'inputs-proj', 'Inputs Proj', 'Brief', ?2, 1700000000000, 1700000000000)",
            params![project_id, canon_root.display().to_string()],
        )
        .expect("seed");

    let registry = Arc::new(SpecRegistry::new(pool));
    let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 4170);
    let daemon_nonce = state.auth.daemon_nonce.clone();
    let router = wrap_with_standalone_parity(
        build_router(state.clone()),
        state,
        StaticSpaHandler::embedded_fallback(),
    );
    let bound_host = "127.0.0.1:4170";

    let editor_body = serde_json::to_vec(&serde_json::json!({ "role": "editor" })).unwrap();
    let (ls_st, ls_json) = send_req(
        &router,
        "POST",
        "/api/v1/auth/local-session",
        &[
            ("host", bound_host),
            ("sec-fetch-site", "same-origin"),
            ("x-cowok-daemon-nonce", daemon_nonce.as_str()),
        ],
        editor_body,
    )
    .await;
    assert_eq!(ls_st, StatusCode::OK);
    let local_tok = ls_json["sessionToken"].as_str().expect("token").to_string();

    let uri = format!("/api/v1/projects/{project_id}/inputs/upload");
    let bad_body = serde_json::to_vec(&serde_json::json!({
        "fileName": "../escape.md",
        "contentBase64": B64_STD.encode(b"bad"),
    }))
    .unwrap();
    let (bad_st, _) = send_req(
        &router,
        "POST",
        &uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        bad_body,
    )
    .await;
    assert_eq!(bad_st, StatusCode::UNPROCESSABLE_ENTITY);

    let good_body = serde_json::to_vec(&serde_json::json!({
        "fileName": "brief-v1.md",
        "contentBase64": B64_STD.encode(b"# Project Brief\nHello"),
    }))
    .unwrap();
    let (ok_st, ok_json) = send_req(
        &router,
        "POST",
        &uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        good_body,
    )
    .await;
    assert_eq!(ok_st, StatusCode::CREATED, "expected 201, got {ok_json}");
    assert_eq!(
        ok_json["data"]["relPath"],
        ".cowok-design/inputs/brief-v1.md"
    );
    assert!(canon_root
        .join(".cowok-design/inputs/brief-v1.md")
        .is_file());

    // Vault CRUD: GET /inputs, GET /inputs/:name, POST /inputs/import-folder, DELETE /inputs/:name
    let list_uri = format!("/api/v1/projects/{project_id}/inputs");
    let (list_st, list_json) = send_req(
        &router,
        "GET",
        &list_uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        Vec::new(),
    )
    .await;
    assert_eq!(list_st, StatusCode::OK, "list failed: {list_json}");
    assert_eq!(list_json["data"]["files"][0]["fileName"], "brief-v1.md");

    let read_uri = format!("/api/v1/projects/{project_id}/inputs/brief-v1.md");
    let (read_st, read_json) = send_req(
        &router,
        "GET",
        &read_uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        Vec::new(),
    )
    .await;
    assert_eq!(read_st, StatusCode::OK, "read failed: {read_json}");
    assert_eq!(read_json["data"]["contentText"], "# Project Brief\nHello");

    let import_src = tmp.path().join("import-src");
    std::fs::create_dir_all(&import_src).unwrap();
    std::fs::write(import_src.join("brand-notes.md"), b"# Notes").unwrap();
    let import_uri = format!("/api/v1/projects/{project_id}/inputs/import-folder");
    let (imp_st, imp_json) = send_req(
        &router,
        "POST",
        &import_uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({ "folderPath": import_src.to_string_lossy() }))
            .unwrap(),
    )
    .await;
    assert_eq!(imp_st, StatusCode::OK, "import-folder failed: {imp_json}");
    assert_eq!(
        imp_json["data"]["imported"][0]["fileName"],
        "brand-notes.md"
    );

    let (sys_st, _) = send_req(
        &router,
        "POST",
        &import_uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({ "folderPath": "/etc" })).unwrap(),
    )
    .await;
    assert_eq!(sys_st, StatusCode::FORBIDDEN);

    let del_uri = format!("/api/v1/projects/{project_id}/inputs/brand-notes.md");
    let (del_st, del_json) = send_req(
        &router,
        "DELETE",
        &del_uri,
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        Vec::new(),
    )
    .await;
    assert_eq!(del_st, StatusCode::OK, "delete failed: {del_json}");
    assert!(!canon_root
        .join(".cowok-design/inputs/brand-notes.md")
        .exists());

    // Round 4 F-05: POST /api/v1/patch rejects portalKey = "all" with 403 READ_ONLY_OVERVIEW
    let all_patch_body = serde_json::to_vec(&serde_json::json!({
        "projectId": project_id,
        "screenId": "settings",
        "portalKey": "all",
        "baseArtifactSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "ffId": "sec-header",
        "opKind": "TEXT_EDIT",
        "payloadJson": { "text": "blocked" },
        "portalId": "DeveloperPortal"
    }))
    .unwrap();
    let (all_st, all_json) = send_req(
        &router,
        "POST",
        "/api/v1/patch",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        all_patch_body,
    )
    .await;
    assert_eq!(
        all_st,
        StatusCode::FORBIDDEN,
        "expected 403, got {all_json}"
    );
    assert_eq!(all_json["error"]["code"], "READ_ONLY_OVERVIEW");

    // R25: detect-edge-cases & apply-edge-cases HTTP route security + persistence + 403 on portalKey=all
    let (node_st, node_json) = send_req(
        &router,
        "POST",
        &format!("/api/projects/{project_id}/flow/nodes"),
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({
            "screenKey": "studio-render",
            "title": "Render Studio",
            "nodeType": "screen",
            "routePath": "/studio",
            "posX": 200,
            "posY": 160
        }))
        .unwrap(),
    )
    .await;
    assert_eq!(
        node_st,
        StatusCode::CREATED,
        "create node failed: {node_json}"
    );

    let (det_st, det_json) = send_req(
        &router,
        "POST",
        "/api/v1/flows/detect-edge-cases?portalKey=default",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({ "projectId": project_id, "portalKey": "default" }))
            .unwrap(),
    )
    .await;
    assert_eq!(
        det_st,
        StatusCode::OK,
        "detect-edge-cases failed: {det_json}"
    );
    let candidates = det_json["data"]["candidates"]
        .as_array()
        .expect("candidates array");
    assert!(
        !candidates.is_empty(),
        "expected uncovered edge-case candidates"
    );

    let (app_all_st, _) = send_req(
        &router,
        "POST",
        "/api/v1/flows/apply-edge-cases?portalKey=all",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({
            "projectId": project_id,
            "portalKey": "all",
            "candidates": [candidates[0].clone()]
        }))
        .unwrap(),
    )
    .await;
    assert_eq!(app_all_st, StatusCode::FORBIDDEN);

    let (app_st, app_json) = send_req(
        &router,
        "POST",
        "/api/v1/flows/apply-edge-cases?portalKey=default",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({
            "projectId": project_id,
            "portalKey": "default",
            "candidates": [candidates[0].clone()]
        }))
        .unwrap(),
    )
    .await;
    assert_eq!(
        app_st,
        StatusCode::OK,
        "apply-edge-cases failed: {app_json}"
    );
    assert_eq!(app_json["data"]["addedNodes"].as_array().unwrap().len(), 1);
    assert_eq!(app_json["data"]["addedEdges"].as_array().unwrap().len(), 2);

    // Unauthenticated detect-edge-cases must reject 401
    let (unauth_st, _) = send_req(
        &router,
        "POST",
        "/api/v1/flows/detect-edge-cases?portalKey=default",
        &[("host", bound_host)],
        serde_json::to_vec(&serde_json::json!({ "projectId": project_id, "portalKey": "default" }))
            .unwrap(),
    )
    .await;
    assert_eq!(unauth_st, StatusCode::UNAUTHORIZED);

    // Conflicting query vs body portalKey must reject 422 INVALID_REQUEST
    let (conflict_st, conflict_json) = send_req(
        &router,
        "POST",
        "/api/v1/flows/detect-edge-cases?portalKey=default",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({ "projectId": project_id, "portalKey": "other" }))
            .unwrap(),
    )
    .await;
    assert_eq!(conflict_st, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(conflict_json["error"]["code"], "INVALID_REQUEST");

    // Re-applying same candidate over HTTP is idempotent
    let (reapp_st, reapp_json) = send_req(
        &router,
        "POST",
        "/api/v1/flows/apply-edge-cases?portalKey=default",
        &[
            ("host", bound_host),
            ("x-cowok-session-token", local_tok.as_str()),
        ],
        serde_json::to_vec(&serde_json::json!({
            "projectId": project_id,
            "portalKey": "default",
            "candidates": [candidates[0].clone()]
        }))
        .unwrap(),
    )
    .await;
    assert_eq!(reapp_st, StatusCode::OK);
    assert_eq!(reapp_json["data"]["skippedDuplicateCount"], 1);
}
