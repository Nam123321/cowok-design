// @story 15.1
// @implements Wave 1B Integration Tests — Cloud Admin & Distribution Ops /api/v1 Parity, Shared Rate Limiter,
//   CORS Admin Headers, Strict Non-Legacy Bearer on /api/v1/chat-sessions/*, Standalone Sessions, Workspace Tabs & Chart Drafts OCC
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin::cloud_admin_router_with_limiter;
#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin_auth::{
    issue_admin_session_token, sign_oidc_assertion, AdminSessionClaims, CloudAdminRole,
    IngestRateLimiter, OidcAssertionClaims, DEFAULT_DEV_MFA_CODE,
};
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;

struct TestHarness {
    _tmp: TempDir,
    #[allow(dead_code)]
    state: Arc<DaemonAppState>,
    router: Router,
    tok_alpha: String,
    tok_beta: String,
    tok_viewer: String,
}

fn setup_harness() -> TestHarness {
    let tmp = TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(".cowok-design/wave1-parity.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(registry, "127.0.0.1".into(), 4175));
    let exp = Utc::now().timestamp() + 3600;

    let tok_alpha = format!("sess-alpha-{}", uuid::Uuid::new_v4());
    state.auth.insert_session(
        tok_alpha.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "user-alpha".into(),
            role: "editor".into(),
        },
        exp,
    );
    let tok_beta = format!("sess-beta-{}", uuid::Uuid::new_v4());
    state.auth.insert_session(
        tok_beta.clone(),
        FlowPrincipal {
            tenant_id: "tenant-beta".into(),
            user_id: "user-beta".into(),
            role: "editor".into(),
        },
        exp,
    );
    let tok_viewer = format!("sess-viewer-{}", uuid::Uuid::new_v4());
    state.auth.insert_session(
        tok_viewer.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "viewer-alpha".into(),
            role: "viewer".into(),
        },
        exp,
    );

    let router = build_router((*state).clone());
    TestHarness {
        _tmp: tmp,
        state,
        router,
        tok_alpha,
        tok_beta,
        tok_viewer,
    }
}

async fn send_req(
    router: &Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4175");
    for (k, v) in headers {
        builder = builder.header(*k, *v);
    }
    let req = if let Some(payload) = body {
        builder
            .header("content-type", "application/json")
            .body(Body::from(payload.to_string()))
            .expect("build json req")
    } else {
        builder.body(Body::empty()).expect("build empty req")
    };
    let resp = router.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let resp_headers = resp.headers().clone();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    let parsed = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, resp_headers, parsed)
}

#[cfg(feature = "cloud-control-plane")]
fn make_superadmin_token() -> String {
    let now = Utc::now().timestamp();
    issue_admin_session_token(&AdminSessionClaims {
        subject: "oidc:wave1-superadmin".to_string(),
        email: "superadmin@cowok.local".to_string(),
        role: CloudAdminRole::SuperAdmin,
        mfa_verified: true,
        oidc_provider: "google".to_string(),
        issued_at: now,
        expires_at: now + 3600,
        jti: format!("jti_{}", uuid::Uuid::new_v4().simple()),
    })
    .expect("issue superadmin token")
}

#[cfg(feature = "cloud-control-plane")]
#[tokio::test]
async fn cloud_admin_api_v1_aliases_parity_cors_and_shared_rate_limiter() {
    let h = setup_harness();

    // 1. CORS preflight must advertise X-Admin-Session and X-Cloud-Admin-Oidc-Secret
    let (opt_status, opt_headers, _) = send_req(
        &h.router,
        Method::OPTIONS,
        "/api/v1/cloud-admin/tickets",
        &[("origin", "http://127.0.0.1:4175")],
        None,
    )
    .await;
    assert_eq!(opt_status, StatusCode::NO_CONTENT);
    let allow_hdrs = opt_headers
        .get("access-control-allow-headers")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        allow_hdrs.contains("X-Admin-Session"),
        "missing X-Admin-Session in {allow_hdrs}"
    );
    assert!(
        allow_hdrs.contains("X-Cloud-Admin-Oidc-Secret"),
        "missing X-Cloud-Admin-Oidc-Secret in {allow_hdrs}"
    );

    // 2. Auth session via /api/v1/cloud-admin/auth/session
    let now = Utc::now().timestamp();
    let assertion = sign_oidc_assertion(
        &h.state.auth.daemon_nonce,
        &OidcAssertionClaims {
            oidc_provider: "google".into(),
            subject: "oidc:wave1-admin".into(),
            email: "sup@cowok.design".into(),
            role: CloudAdminRole::SuperAdmin,
            issued_at: now,
            expires_at: now + 300,
        },
    )
    .expect("sign oidc");

    let (auth_st, _, auth_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/cloud-admin/auth/session",
        &[],
        Some(json!({
            "oidcProvider": "google",
            "subject": "oidc:wave1-admin",
            "email": "sup@cowok.design",
            "role": "SUPER_ADMIN",
            "mfaVerified": true,
            "mfaCode": DEFAULT_DEV_MFA_CODE,
            "oidcAssertion": assertion
        })),
    )
    .await;
    assert_eq!(auth_st, StatusCode::OK, "auth_body={auth_body}");
    let admin_tok = auth_body["data"]["sessionToken"]
        .as_str()
        .expect("sessionToken");

    // 3. Ingest ticket + telemetry + list/reply/attachment/clusters/funnel/crashes/audit-logs (zero 404s)
    let (ing_st, _, ing_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/cloud-admin/ingest/tickets",
        &[("x-client-ip", "203.0.113.5")],
        Some(json!({
            "installId": "inst_wave1_001",
            "category": "bug",
            "priority": "P1",
            "title": "Standalone binary parity check",
            "description": "Verifying /api/v1/cloud-admin/ingest/tickets",
            "channel": "desktop",
            "hostClient": "standalone",
            "appVersion": "1.5.0",
            "idempotencyKey": "idem-wave1-ticket-001"
        })),
    )
    .await;
    assert_eq!(ing_st, StatusCode::CREATED, "ing_body={ing_body}");
    let ticket_id = ing_body["data"]["ticket"]["id"]
        .as_str()
        .expect("ticket id")
        .to_string();

    let (tel_st, _, _) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/cloud-admin/ingest/telemetry",
        &[("x-client-ip", "203.0.113.5")],
        Some(json!({
            "installId": "inst_wave1_001",
            "channel": "desktop",
            "hostClient": "standalone",
            "appVersion": "1.5.0",
            "events": [{
                "eventName": "workbench_opened",
                "timestamp": now,
                "properties": {}
            }]
        })),
    )
    .await;
    assert_ne!(tel_st, StatusCode::NOT_FOUND);

    let (reply_st, _, reply_body) = send_req(
        &h.router,
        Method::POST,
        &format!("/api/v1/cloud-admin/tickets/{ticket_id}/reply"),
        &[("x-admin-session", admin_tok)],
        Some(json!({
            "body": "Acknowledged from wave1 test",
            "status": "replied"
        })),
    )
    .await;
    assert!(
        reply_st == StatusCode::OK || reply_st == StatusCode::CREATED,
        "reply_st={reply_st} reply_body={reply_body}"
    );

    let (att_st, _, att_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/cloud-admin/tickets/{ticket_id}/attachment"),
        &[("x-admin-session", admin_tok)],
        None,
    )
    .await;
    // Ticket has no attachment, so handler returns structured JSON error (ATTACHMENT_NOT_FOUND), not route 404
    assert!(
        att_body["error"]["code"].is_string(),
        "expected handler JSON error envelope for attachment, got status={att_st} body={att_body}"
    );

    for (method, path) in [
        (Method::GET, "/api/v1/cloud-admin/tickets"),
        (Method::GET, "/api/v1/cloud-admin/clusters"),
        (Method::GET, "/api/v1/cloud-admin/analytics/funnel"),
        (Method::GET, "/api/v1/cloud-admin/crashes"),
        (Method::GET, "/api/v1/cloud-admin/audit-logs"),
    ] {
        let (st, _, body) = send_req(
            &h.router,
            method,
            path,
            &[("x-admin-session", admin_tok)],
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK, "path={path} body={body}");
    }

    let (cl_st, _, cl_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/cloud-admin/clusters",
        &[("x-admin-session", admin_tok)],
        Some(json!({
            "title": "Wave 1 Parity Cluster",
            "ticketIds": [ticket_id]
        })),
    )
    .await;
    assert!(
        cl_st == StatusCode::OK || cl_st == StatusCode::CREATED,
        "cl_st={cl_st} cl_body={cl_body}"
    );

    // 4. EC-02: Shared Arc<IngestRateLimiter> across /v1/ingest/tickets AND /api/v1/cloud-admin/ingest/tickets
    let shared_limiter = Arc::new(IngestRateLimiter::new(2, 60));
    let rl_app = cloud_admin_router_with_limiter(shared_limiter).with_state((*h.state).clone());
    let mk_payload = |key: &str| {
        json!({
            "installId": "inst_rl_001",
            "category": "bug",
            "priority": "P2",
            "title": format!("RL ticket {key}"),
            "description": "Rate limit parity verification",
            "channel": "desktop",
            "hostClient": "standalone",
            "appVersion": "1.5.0",
            "idempotencyKey": key
        })
    };
    let (s1, _, _) = send_req(
        &rl_app,
        Method::POST,
        "/v1/ingest/tickets",
        &[("x-client-ip", "198.51.100.77")],
        Some(mk_payload("rl-1")),
    )
    .await;
    let (s2, _, _) = send_req(
        &rl_app,
        Method::POST,
        "/api/v1/cloud-admin/ingest/tickets",
        &[("x-client-ip", "198.51.100.77")],
        Some(mk_payload("rl-2")),
    )
    .await;
    let (s3, _, _) = send_req(
        &rl_app,
        Method::POST,
        "/api/v1/cloud-admin/ingest/tickets",
        &[("x-client-ip", "198.51.100.77")],
        Some(mk_payload("rl-3")),
    )
    .await;
    assert_eq!(s1, StatusCode::CREATED);
    assert_eq!(s2, StatusCode::CREATED);
    assert_eq!(
        s3,
        StatusCode::TOO_MANY_REQUESTS,
        "expected shared rate limiter 429 on 3rd request across /v1 and /api/v1/cloud-admin"
    );
}

#[cfg(feature = "cloud-control-plane")]
#[tokio::test]
async fn distribution_ops_api_v1_aliases_all_18_zero_404_parity() {
    let h = setup_harness();
    let admin_tok = make_superadmin_token();

    // All GET routes should return 200 OK via full build_router()
    for path in [
        "/api/v1/distribution-ops/releases/rollout",
        "/api/v1/distribution-ops/releases/latest",
        "/api/v1/distribution-ops/skills/catalog",
        "/api/v1/distribution-ops/skills/catalog-manifest",
        "/api/v1/distribution-ops/experiments",
        "/api/v1/distribution-ops/experiments-manifest",
        "/api/v1/distribution-ops/skills/quarantine",
        "/api/v1/distribution-ops/skills/advisories-manifest",
        "/api/v1/distribution-ops/licenses",
        "/api/v1/distribution-ops/audit-logs",
    ] {
        let (st, _, body) = send_req(
            &h.router,
            Method::GET,
            path,
            &[("x-admin-session", &admin_tok)],
            None,
        )
        .await;
        assert_ne!(st, StatusCode::NOT_FOUND, "404 on GET {path}: {body}");
        assert_eq!(
            st,
            StatusCode::OK,
            "unexpected status on GET {path}: {body}"
        );
    }

    // All 8 POST routes must resolve to handlers (zero 404s)
    for (path, payload) in [
        ("/api/v1/distribution-ops/releases/rollout", json!({})),
        ("/api/v1/distribution-ops/skills/catalog", json!({})),
        ("/api/v1/distribution-ops/skills/catalog/bulk", json!({})),
        ("/api/v1/distribution-ops/experiments", json!({})),
        ("/api/v1/distribution-ops/skills/quarantine", json!({})),
        ("/api/v1/distribution-ops/licenses", json!({})),
        ("/api/v1/distribution-ops/edge/sync", json!({})),
        ("/api/v1/distribution-ops/federation/cowok-org", json!({})),
    ] {
        let (st, _, body) = send_req(
            &h.router,
            Method::POST,
            path,
            &[("x-admin-session", &admin_tok)],
            Some(payload),
        )
        .await;
        assert_ne!(st, StatusCode::NOT_FOUND, "404 on POST {path}: {body}");
        assert_ne!(
            st,
            StatusCode::METHOD_NOT_ALLOWED,
            "405 on POST {path}: {body}"
        );
    }
}

#[tokio::test]
async fn standalone_sessions_crud_pin_ordering_strict_bearer_and_cross_tenant_404() {
    let h = setup_harness();

    // 1. Strict non-legacy bearer enforcement on /api/v1/chat-sessions/*
    let (legacy_st, _, _) = send_req(
        &h.router,
        Method::GET,
        "/api/v1/chat-sessions/standalone",
        &[("authorization", "Bearer non-superadmin-legacy-token")],
        None,
    )
    .await;
    assert_eq!(legacy_st, StatusCode::UNAUTHORIZED);

    // 2. Viewer cannot create standalone session
    let (viewer_st, _, _) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_viewer)],
        Some(json!({ "title": "Viewer Blocked" })),
    )
    .await;
    assert_eq!(viewer_st, StatusCode::FORBIDDEN);

    // 3. Tenant Alpha creates two standalone sessions
    let (c1_st, _, c1) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "title": "First Session", "entryKind": "fe-dag" })),
    )
    .await;
    assert_eq!(c1_st, StatusCode::CREATED, "c1={c1}");
    let sid1 = c1["id"].as_str().expect("sid1").to_string();
    assert_eq!(c1["sessionScope"], "standalone");
    assert_eq!(c1["isPinned"], false);

    let (c2_st, _, c2) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "title": "Second Session", "entryKind": "presentation" })),
    )
    .await;
    assert_eq!(c2_st, StatusCode::CREATED, "c2={c2}");
    let sid2 = c2["id"].as_str().expect("sid2").to_string();
    assert_eq!(c2["entryKind"], "presentation");

    // 4. Pin sid1 and rename it; list must put sid1 FIRST (is_pinned DESC, updated_at DESC)
    let (p_st, _, patched) = send_req(
        &h.router,
        Method::PATCH,
        &format!("/api/v1/chat-sessions/{sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "isPinned": true, "title": "Pinned Alpha Session" })),
    )
    .await;
    assert_eq!(p_st, StatusCode::OK, "patched={patched}");
    assert_eq!(patched["isPinned"], true);
    assert_eq!(patched["title"], "Pinned Alpha Session");

    let (list_st, _, list_body) = send_req(
        &h.router,
        Method::GET,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(list_st, StatusCode::OK);
    let sessions = list_body["sessions"].as_array().expect("sessions array");
    assert_eq!(sessions.len(), 2);
    assert_eq!(sessions[0]["id"], sid1);
    assert_eq!(sessions[0]["isPinned"], true);
    assert_eq!(sessions[1]["id"], sid2);

    // 5. Cross-tenant isolation: Tenant Beta sees 0 sessions and gets 404 on PATCH & DELETE
    let (b_list_st, _, b_list) = send_req(
        &h.router,
        Method::GET,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_beta)],
        None,
    )
    .await;
    assert_eq!(b_list_st, StatusCode::OK);
    assert_eq!(b_list["sessions"].as_array().unwrap().len(), 0);

    let (b_patch_st, _, b_patch) = send_req(
        &h.router,
        Method::PATCH,
        &format!("/api/v1/chat-sessions/{sid1}"),
        &[("x-cowok-session-token", &h.tok_beta)],
        Some(json!({ "isPinned": false })),
    )
    .await;
    assert_eq!(b_patch_st, StatusCode::NOT_FOUND, "b_patch={b_patch}");
    assert_eq!(b_patch["code"], "RESOURCE_NOT_FOUND");

    let (b_del_st, _, _) = send_req(
        &h.router,
        Method::DELETE,
        &format!("/api/v1/chat-sessions/{sid1}"),
        &[("x-cowok-session-token", &h.tok_beta)],
        None,
    )
    .await;
    assert_eq!(b_del_st, StatusCode::NOT_FOUND);

    // 6. Tenant Beta can still create its own standalone session without default project collision
    let (b_create_st, _, b_created) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_beta)],
        Some(json!({ "title": "Beta Standalone" })),
    )
    .await;
    assert_eq!(b_create_st, StatusCode::CREATED, "b_created={b_created}");

    // 7. Tenant Alpha deletes sid1, second delete returns 404
    let (del_st, _, del_body) = send_req(
        &h.router,
        Method::DELETE,
        &format!("/api/v1/chat-sessions/{sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(del_st, StatusCode::OK, "del_body={del_body}");
    assert_eq!(del_body["deleted"], true);

    let (del2_st, _, _) = send_req(
        &h.router,
        Method::DELETE,
        &format!("/api/v1/chat-sessions/{sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(del2_st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn workspace_tabs_and_chart_drafts_occ_and_cross_tenant_404() {
    let h = setup_harness();

    // Create a project for Tenant Alpha
    let (proj_st, _, proj_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/projects",
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "slug": "wave1-persistence-project",
            "name": "Wave1 Persistence Project",
            "product_brief": "Testing workspace tabs and chart drafts OCC"
        })),
    )
    .await;
    assert_eq!(proj_st, StatusCode::CREATED, "proj_body={proj_body}");
    let project_id = proj_body["id"].as_str().expect("project id").to_string();

    // 1. Workspace tabs: initial empty state
    let (t0_st, _, t0) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/workspace-tabs"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(t0_st, StatusCode::OK, "t0={t0}");
    assert_eq!(t0["tabs"].as_array().unwrap().len(), 0);
    assert_eq!(t0["activeTabId"], "");
    assert_eq!(t0["revision"], 0);

    // 2. Workspace tabs: PUT increments revision monotonically (1 -> 2)
    let tabs_payload = json!({
        "tabs": [
            { "id": "tab-userflow", "title": "Userflow", "iconName": "workflow", "format": "dag", "isClosable": false },
            { "id": "tab-spec", "title": "PRD.md", "iconName": "wiki", "format": "md", "isClosable": true }
        ],
        "activeTabId": "tab-spec"
    });
    let (t1_st, _, t1) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/workspace-tabs"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(tabs_payload.clone()),
    )
    .await;
    assert_eq!(t1_st, StatusCode::OK, "t1={t1}");
    assert_eq!(t1["revision"], 1);
    assert_eq!(t1["activeTabId"], "tab-spec");

    let (t2_st, _, t2) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/workspace-tabs"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(tabs_payload),
    )
    .await;
    assert_eq!(t2_st, StatusCode::OK);
    assert_eq!(t2["revision"], 2);

    // Cross-tenant 404 on workspace-tabs
    let (tb_get_st, _, _) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/workspace-tabs"),
        &[("x-cowok-session-token", &h.tok_beta)],
        None,
    )
    .await;
    assert_eq!(tb_get_st, StatusCode::NOT_FOUND);
    let (tb_put_st, _, _) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/workspace-tabs"),
        &[("x-cowok-session-token", &h.tok_beta)],
        Some(json!({ "tabs": [], "activeTabId": "" })),
    )
    .await;
    assert_eq!(tb_put_st, StatusCode::NOT_FOUND);

    // 3. Chart drafts: initial null
    let (d0_st, _, d0) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(d0_st, StatusCode::OK, "d0={d0}");
    assert!(d0["draft"].is_null());

    // 4. Chart drafts: PUT with expectedRevision=0 creates revision 1
    let (d1_st, _, d1) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "payload": { "chartType": "bar", "series": [10, 20, 30] },
            "expectedRevision": 0
        })),
    )
    .await;
    assert_eq!(d1_st, StatusCode::OK, "d1={d1}");
    assert_eq!(d1["draft"]["revision"], 1);
    assert_eq!(d1["draft"]["payload"]["chartType"], "bar");

    // 5. Chart drafts OCC: stale expectedRevision=0 returns 409 STALE_REVISION
    let (stale_st, _, stale_body) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "payload": { "chartType": "line", "series": [99] },
            "expectedRevision": 0
        })),
    )
    .await;
    assert_eq!(stale_st, StatusCode::CONFLICT, "stale_body={stale_body}");
    assert_eq!(stale_body["code"], "STALE_REVISION");
    assert_eq!(stale_body["currentRevision"], 1);

    // 6. Chart drafts OCC: matching expectedRevision=1 updates to revision 2
    let (d2_st, _, d2) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "payload": { "chartType": "line", "series": [15, 25, 35] },
            "expectedRevision": 1
        })),
    )
    .await;
    assert_eq!(d2_st, StatusCode::OK, "d2={d2}");
    assert_eq!(d2["draft"]["revision"], 2);

    // 7. Cross-tenant 404 on chart-drafts
    let (db_get_st, _, _) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_beta)],
        None,
    )
    .await;
    assert_eq!(db_get_st, StatusCode::NOT_FOUND);
    let (db_put_st, _, _) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/chart-drafts/revenue-q4"),
        &[("x-cowok-session-token", &h.tok_beta)],
        Some(json!({ "payload": { "hacked": true } })),
    )
    .await;
    assert_eq!(db_put_st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn session_scoped_canvas_tabs_and_flow_snapshot_isolation() {
    let h = setup_harness();

    // 1. Create a project and two project chat sessions + one standalone session
    let (proj_st, _, proj_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/projects",
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "slug": "session-canvas-isolation",
            "name": "Session Canvas Isolation",
            "product_brief": "Verify per-conversation tabs and DAG isolation"
        })),
    )
    .await;
    assert_eq!(proj_st, StatusCode::CREATED, "proj_body={proj_body}");
    let project_id = proj_body["id"].as_str().expect("project id").to_string();

    let (s1_st, _, s1_body) = send_req(
        &h.router,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/sessions"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "title": "Session One", "entryKind": "fe-dag" })),
    )
    .await;
    assert_eq!(s1_st, StatusCode::CREATED, "s1_body={s1_body}");
    let sid1 = s1_body["id"].as_str().expect("sid1").to_string();

    let (s2_st, _, s2_body) = send_req(
        &h.router,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/sessions"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "title": "Session Two", "entryKind": "fe-dag" })),
    )
    .await;
    assert_eq!(s2_st, StatusCode::CREATED, "s2_body={s2_body}");
    let sid2 = s2_body["id"].as_str().expect("sid2").to_string();

    let (st_standalone, _, standalone_body) = send_req(
        &h.router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({ "title": "Standalone Canvas Chat", "entryKind": "fe-dag" })),
    )
    .await;
    assert_eq!(
        st_standalone,
        StatusCode::CREATED,
        "standalone={standalone_body}"
    );
    let sid_standalone = standalone_body["id"]
        .as_str()
        .expect("sid_standalone")
        .to_string();

    // 2. Save workspace tabs strictly for sid1; sid2 stays clean empty without project fallback leakage
    let (put1_st, _, put1_body) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/workspace-tabs?sessionId={sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "tabs": [
                { "id": "tab-userflow", "title": "app-flow.html", "iconName": "globe", "format": "dag", "isClosable": true },
                { "id": "tab-prd-s1", "title": "SPEC-S1.md", "iconName": "wiki", "format": "md", "isClosable": true }
            ],
            "activeTabId": "tab-prd-s1"
        })),
    )
    .await;
    assert_eq!(put1_st, StatusCode::OK, "put1_body={put1_body}");
    assert_eq!(put1_body["activeTabId"], "tab-prd-s1");

    let (get1_st, _, get1_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/workspace-tabs?sessionId={sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(get1_st, StatusCode::OK);
    assert_eq!(get1_body["tabs"].as_array().unwrap().len(), 2);
    assert_eq!(get1_body["activeTabId"], "tab-prd-s1");

    let (get2_st, _, get2_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/workspace-tabs?sessionId={sid2}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(get2_st, StatusCode::OK, "get2_body={get2_body}");
    assert_eq!(get2_body["tabs"].as_array().unwrap().len(), 0);
    assert_eq!(get2_body["revision"], 0);

    // 3. Standalone session canvas tabs route + cross-tenant 404
    let (sa_put_st, _, sa_put_body) = send_req(
        &h.router,
        Method::PUT,
        &format!("/api/v1/chat-sessions/{sid_standalone}/canvas-tabs"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "tabs": [{ "id": "tab-notes", "title": "NOTES.md", "iconName": "wiki", "format": "md", "isClosable": true }],
            "activeTabId": "tab-notes"
        })),
    )
    .await;
    assert_eq!(sa_put_st, StatusCode::OK, "sa_put_body={sa_put_body}");

    let (sa_get_st, _, sa_get_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/chat-sessions/{sid_standalone}/canvas-tabs"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(sa_get_st, StatusCode::OK);
    assert_eq!(sa_get_body["tabs"].as_array().unwrap().len(), 1);
    assert_eq!(sa_get_body["activeTabId"], "tab-notes");

    let (sa_beta_st, _, _) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/chat-sessions/{sid_standalone}/canvas-tabs"),
        &[("x-cowok-session-token", &h.tok_beta)],
        None,
    )
    .await;
    assert_eq!(sa_beta_st, StatusCode::NOT_FOUND);

    // 4. Deploy a DAG node into sid1 and confirm sid2 snapshot has 0 nodes
    let (dep_st, _, dep_body) = send_req(
        &h.router,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/flow/deploy-draft"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        Some(json!({
            "draftId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
            "portalKey": "default",
            "sessionId": sid1,
            "expectedGraphVersion": 1,
            "createdNodes": [{
                "screenKey": "s1-dashboard",
                "title": "Session 1 Dashboard",
                "nodeType": "screen",
                "routePath": "/s1-dashboard",
                "posX": 120.0,
                "posY": 80.0
            }]
        })),
    )
    .await;
    assert_eq!(dep_st, StatusCode::OK, "dep_body={dep_body}");
    assert_eq!(dep_body["nodes"].as_array().unwrap().len(), 1);

    let (snap1_st, _, snap1_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/flow/snapshot?portalKey=default&sessionId={sid1}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(snap1_st, StatusCode::OK);
    assert_eq!(snap1_body["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(snap1_body["nodes"][0]["screenKey"], "s1-dashboard");

    let (snap2_st, _, snap2_body) = send_req(
        &h.router,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/flow/snapshot?portalKey=default&sessionId={sid2}"),
        &[("x-cowok-session-token", &h.tok_alpha)],
        None,
    )
    .await;
    assert_eq!(snap2_st, StatusCode::OK, "snap2_body={snap2_body}");
    assert_eq!(snap2_body["nodes"].as_array().unwrap().len(), 0);
}
