// @epic EPIC-20
// @story STORY-20.1, STORY-20.2
// @implements GAP-01..GAP-06 (HTTP Origin guard, Mcp-Method/Mcp-Name -32020, 202 Accepted notifications, SEP-2127 Server Card, stdio notification silence)
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_daemon(tmp: &TempDir) -> (Arc<DaemonAppState>, axum::Router, String) {
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4171));
    let tok = format!("sess-20-{}", Uuid::new_v4());
    state.auth.insert_session(
        tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "operator-1".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    (state, router, tok)
}

#[tokio::test]
async fn epic20_http_origin_guard_header_mismatch_202_and_server_card() {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, tok) = setup_daemon(&tmp);

    // 1. SEP-2127 Server Card
    let card_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/.well-known/mcp/server-card.json")
                .header("host", "127.0.0.1:4171")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(card_resp.status(), StatusCode::OK);
    let card_bytes = card_resp.into_body().collect().await.unwrap().to_bytes();
    let card: Value = serde_json::from_slice(&card_bytes).expect("server card json");
    assert_eq!(card["remotes"][0]["type"], "streamable-http");
    assert_eq!(card["remotes"][0]["url"], "http://127.0.0.1:4171/mcp");
    assert!(card.get("tools").is_none());
    assert!(
        card["capabilities"]["extensions"]["io.modelcontextprotocol/ui"]["mimeTypes"]
            .as_array()
            .unwrap()
            .contains(&json!("text/html;profile=mcp-app"))
    );

    // 2. Non-loopback Origin rejected with 403 ORIGIN_REJECTED on both /mcp and /api/v1/mcp/rpc
    for rpc_path in ["/mcp", "/api/v1/mcp/rpc"] {
        let evil_resp = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(rpc_path)
                    .header("host", "127.0.0.1:4171")
                    .header("origin", "https://evil.example.com")
                    .header("x-cowok-session-token", &tok)
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::to_vec(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
                            .unwrap(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(evil_resp.status(), StatusCode::FORBIDDEN);
        let evil_bytes = evil_resp.into_body().collect().await.unwrap().to_bytes();
        let evil_json: Value = serde_json::from_slice(&evil_bytes).unwrap();
        assert_eq!(evil_json["code"], "ORIGIN_REJECTED");
    }

    // 2b. GET /mcp returns 405 Method Not Allowed with Allow: POST
    let get_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &tok)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(get_resp.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(
        get_resp
            .headers()
            .get("allow")
            .and_then(|v| v.to_str().ok()),
        Some("POST")
    );

    // 3. Mcp-Method mismatch -> HTTP 400 + JSON-RPC -32020
    let mismatch_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("origin", "http://127.0.0.1:4171")
                .header("mcp-method", "tools/call")
                .header("x-cowok-session-token", &tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" }))
                        .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mismatch_resp.status(), StatusCode::BAD_REQUEST);

    // 3b. resources/read checks Mcp-Name against params.uri (not params.name)
    let uri_mismatch = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("mcp-name", "wrong://uri")
                .header("x-cowok-session-token", &tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "id": 3,
                        "method": "resources/read",
                        "params": { "uri": "cowok-design://rules", "name": "wrong://uri" }
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(uri_mismatch.status(), StatusCode::BAD_REQUEST);

    // 3c. Repeated Mcp-Method headers rejected with 400 -32020
    let dup_hdr = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("mcp-method", "ping")
                .header("mcp-method", "tools/call")
                .header("x-cowok-session-token", &tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({ "jsonrpc": "2.0", "id": 4, "method": "ping" }))
                        .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(dup_hdr.status(), StatusCode::BAD_REQUEST);

    // 3d. workspacePath mismatch returns 400 (-32602), not PROJECT_NOT_FOUND
    let ws_mismatch = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "id": 5,
                        "method": "tools/call",
                        "params": {
                            "name": "get_app_state",
                            "arguments": { "workspacePath": "/tmp/does-not-match-workspace" }
                        }
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ws_mismatch.status(), StatusCode::BAD_REQUEST);
    let ws_bytes = ws_mismatch.into_body().collect().await.unwrap().to_bytes();
    let ws_json: Value = serde_json::from_slice(&ws_bytes).unwrap();
    assert_eq!(ws_json["error"]["code"], -32602);
    let mismatch_bytes = mismatch_resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();
    let mismatch_json: Value = serde_json::from_slice(&mismatch_bytes).unwrap();
    assert_eq!(mismatch_json["error"]["code"], -32020);

    // 4. Notification without id -> 202 Accepted with empty body
    let notif_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(
                        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
                    )
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(notif_resp.status(), StatusCode::ACCEPTED);
    let notif_bytes = notif_resp.into_body().collect().await.unwrap().to_bytes();
    assert!(notif_bytes.is_empty());

    // 5. GET /api/v1/mcp/external-activity exposes 9 hosts including claude_desktop and windsurf
    let act_resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/mcp/external-activity")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &tok)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(act_resp.status(), StatusCode::OK);
    let act_bytes = act_resp.into_body().collect().await.unwrap().to_bytes();
    let act_json: Value = serde_json::from_slice(&act_bytes).unwrap();
    assert_eq!(act_json["data"]["serverUrl"], "http://127.0.0.1:4171/mcp");
    let host_ids: Vec<String> = act_json["data"]["hosts"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|h| h["hostId"].as_str().map(str::to_string))
        .collect();
    assert!(host_ids.contains(&"claude_desktop".to_string()));
    assert!(host_ids.contains(&"windsurf".to_string()));
}

#[test]
fn epic20_stdio_cli_silent_on_notification_and_responds_to_server_discover() {
    let bin_from_cargo = std::path::Path::new(env!("CARGO_BIN_EXE_cowok-design"))
        .canonicalize()
        .expect("canonical cowok-design bin");
    let bin = mcp_gateway::resolve_cowok_cli_binary().expect("cowok-design binary present");
    assert_eq!(bin, bin_from_cargo);
    let tmp = TempDir::new().expect("tempdir");

    let mut child = Command::new(&bin)
        .args(["mcp", "serve", "--workspace"])
        .arg(tmp.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn cowok-design mcp serve");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    // Send notification first (must produce ZERO stdout bytes), then server/discover id=42.
    // If the server wrongly emits a frame for notifications/initialized, the very first line read
    // will NOT have id=42.
    writeln!(
        stdin,
        "{}",
        json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
    )
    .unwrap();
    writeln!(
        stdin,
        "{}",
        json!({ "jsonrpc": "2.0", "id": 42, "method": "server/discover" })
    )
    .unwrap();
    stdin.flush().unwrap();

    let mut line = String::new();
    let n = reader.read_line(&mut line).expect("read discover response");
    assert!(n > 0);
    let parsed: Value = serde_json::from_str(&line).expect("valid json line");
    assert_eq!(parsed["id"], 42);
    assert_eq!(parsed["result"]["protocolVersion"], "2026-07-28");

    drop(stdin);
    let _ = child.wait();
}

#[tokio::test]
async fn epic20_idless_http_notifications_stay_silent_and_verify_requires_write_role() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, editor_tok) = setup_daemon(&tmp);

    // Viewer session for RBAC test
    let viewer_tok = format!("sess-viewer-{}", Uuid::new_v4());
    state.auth.insert_session(
        viewer_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "viewer-1".into(),
            role: "viewer".into(),
        },
        Utc::now().timestamp() + 3600,
    );

    // 1. Id-less notifications with mismatched Mcp-Method, Mcp-Name, or workspacePath MUST return 202 empty body
    let cases = [
        (
            Some("tools/call"),
            None,
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
        ),
        (
            None,
            Some("wrong_tool"),
            json!({
                "jsonrpc": "2.0",
                "method": "tools/call",
                "params": { "name": "get_app_state" }
            }),
        ),
        (
            None,
            None,
            json!({
                "jsonrpc": "2.0",
                "method": "tools/call",
                "params": {
                    "name": "get_app_state",
                    "arguments": { "workspacePath": "/tmp/non-matching-ws" }
                }
            }),
        ),
    ];
    for (hdr_method, hdr_name, body_val) in cases {
        let mut req_b = Request::builder()
            .method("POST")
            .uri("/mcp")
            .header("host", "127.0.0.1:4171")
            .header("x-cowok-session-token", &editor_tok)
            .header("content-type", "application/json");
        if let Some(m) = hdr_method {
            req_b = req_b.header("mcp-method", m);
        }
        if let Some(n) = hdr_name {
            req_b = req_b.header("mcp-name", n);
        }
        let resp = router
            .clone()
            .oneshot(
                req_b
                    .body(Body::from(serde_json::to_vec(&body_val).unwrap()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::ACCEPTED);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        assert!(
            bytes.is_empty(),
            "id-less notification must return empty body"
        );
    }

    // 2. Repeated Mcp-Method header on id-less notification also stays silent
    let dup_notif = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/mcp")
                .header("host", "127.0.0.1:4171")
                .header("mcp-method", "ping")
                .header("mcp-method", "tools/call")
                .header("x-cowok-session-token", &editor_tok)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({ "jsonrpc": "2.0", "method": "ping" })).unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(dup_notif.status(), StatusCode::ACCEPTED);
    assert!(dup_notif
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .is_empty());

    // 3. POST /api/v1/mcp/hosts/verify rejects viewer role with 403 FORBIDDEN
    let viewer_verify = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/mcp/hosts/verify")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &viewer_tok)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(viewer_verify.status(), StatusCode::FORBIDDEN);

    // 4. POST /api/v1/mcp/hosts/verify succeeds for editor role with full 4-version card
    let editor_verify = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/mcp/hosts/verify")
                .header("host", "127.0.0.1:4171")
                .header("x-cowok-session-token", &editor_tok)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(editor_verify.status(), StatusCode::OK);
    let ev_bytes = editor_verify
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();
    let ev_json: Value = serde_json::from_slice(&ev_bytes).unwrap();
    assert_eq!(ev_json["data"]["ok"], true, "verify payload: {ev_json}");
    assert_eq!(ev_json["data"]["protocolVersion"], "2026-07-28");
    let supported = ev_json["data"]["supportedProtocolVersions"]
        .as_array()
        .expect("supportedProtocolVersions array");
    assert_eq!(supported.len(), 4);
}
