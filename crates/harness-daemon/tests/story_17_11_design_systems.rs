// @story 17.11
// @implements AC-01, AC-03, AC-06, AC-08 (Bundled Design Systems API, Lifecycle Integration, Locked Brand Guard & Audit)
use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_app(tmp: &TempDir) -> (Arc<DaemonAppState>, axum::Router, String, String, String) {
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let pid = Uuid::new_v4().to_string();
    let tid = "tenant-1711".to_string();
    let other_tid = "tenant-other".to_string();
    let now = Utc::now().timestamp_millis();

    {
        let conn = reg.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Design Systems QA', ?4, 'Brief', 'ACTIVE', ?5, ?5)",
            params![pid, tid, format!("ds-{}", &pid[..6]), tmp.path().display().to_string(), now],
        )
        .expect("insert project");
    }

    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let exp = Utc::now().timestamp() + 3600;
    let tok = format!("sess-1711-{}", Uuid::new_v4());
    state.auth.insert_session(
        tok.clone(),
        FlowPrincipal {
            tenant_id: tid,
            user_id: "designer-1".into(),
            role: "editor".into(),
        },
        exp,
    );
    let other_tok = format!("sess-other-{}", Uuid::new_v4());
    state.auth.insert_session(
        other_tok.clone(),
        FlowPrincipal {
            tenant_id: other_tid,
            user_id: "intruder".into(),
            role: "editor".into(),
        },
        exp,
    );

    let router = build_router((*state).clone());
    (state, router, pid, tok, other_tok)
}

async fn send_json(
    router: &axum::Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("origin", "http://127.0.0.1:4170")
        .header("x-cowok-session-token", token);
    let req = if let Some(b) = body {
        builder = builder.header("content-type", "application/json");
        builder.body(Body::from(b.to_string())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let resp = router.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json_val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json_val)
}

#[tokio::test]
async fn story_17_11_design_systems_endpoints_guard_and_lifecycle_integration() {
    let tmp = TempDir::new().unwrap();
    let (state, router, pid, tok, other_tok) = setup_app(&tmp);

    // 1. List 134 bundled systems & slices
    let (st, list_body) = send_json(
        &router,
        "GET",
        "/api/v1/design-systems?q=linear&slice=components",
        &tok,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let data = &list_body["data"];
    assert_eq!(data["license"], "MIT");
    assert!(data["total"].as_u64().unwrap_or(0) >= 1);
    assert!(data["sliceItems"].as_array().unwrap().len() >= 24);

    // 2. Detail + path-traversal rejection
    let (st_bad, bad_body) = send_json(
        &router,
        "GET",
        "/api/v1/design-systems/..%2Fetc%2Fpasswd",
        &tok,
        None,
    )
    .await;
    assert_eq!(st_bad, StatusCode::BAD_REQUEST);
    assert_eq!(bad_body["error"]["code"], "INVALID_DESIGN_SYSTEM_SLUG");

    let (st_det, det_body) = send_json(
        &router,
        "GET",
        "/api/v1/design-systems/linear-app",
        &tok,
        None,
    )
    .await;
    assert_eq!(st_det, StatusCode::OK);
    assert_eq!(det_body["data"]["entry"]["slug"], "linear-app");
    assert!(!det_body["data"]["markdown"]
        .as_str()
        .unwrap_or("")
        .is_empty());

    // 3. Apply preview (no DB mutation) -> apply (updates DESIGN_TOKENS + lifecycle status)
    let (st_prev, prev_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/linear-app/apply"),
        &tok,
        Some(json!({ "mode": "preview" })),
    )
    .await;
    assert_eq!(st_prev, StatusCode::OK);
    assert_eq!(prev_body["data"]["mode"], "preview");
    assert_eq!(
        prev_body["data"]["updatedSpecs"].as_array().unwrap().len(),
        0
    );
    assert_eq!(
        prev_body["data"]["previewCssVars"]["--bg-canvas"],
        "#010102"
    );

    // Cross-tenant attempt blocked cleanly
    let (st_x, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/linear-app/apply"),
        &other_tok,
        Some(json!({ "mode": "apply" })),
    )
    .await;
    assert_eq!(st_x, StatusCode::FORBIDDEN);

    let (st_apply, apply_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/linear-app/apply"),
        &tok,
        Some(json!({ "mode": "apply" })),
    )
    .await;
    assert_eq!(st_apply, StatusCode::OK);
    assert_eq!(apply_body["data"]["appliedSlug"], "linear-app");

    // Lifecycle status immediately reflects DESIGN_TOKENS.md present in Stage 2
    let (st_lc, lc_body) = send_json(
        &router,
        "GET",
        &format!("/api/v1/projects/{pid}/lifecycle-status"),
        &tok,
        None,
    )
    .await;
    assert_eq!(st_lc, StatusCode::OK);
    assert!(lc_body["data"]["totalPresent"].as_u64().unwrap_or(0) >= 1);

    // 4a. Loose prose mentioning "confirmed" under DRAFT does NOT falsely lock
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO hidden_spec_documents (id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at)
             VALUES (?1, 'tenant-1711', ?2, '02_BRAND_IDENTITY', 1, 'sha-draft', '# Brand\nStatus: DRAFT\nNote: Not yet confirmed.', ?3)",
            params![Uuid::new_v4().to_string(), pid, Utc::now().timestamp_millis()],
        )
        .unwrap();
    }
    let (st_draft, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/notion/apply"),
        &tok,
        Some(json!({ "mode": "apply", "confirmLockedRuleOverride": false })),
    )
    .await;
    assert_eq!(st_draft, StatusCode::OK);

    // 4b. Confirm BRAND_IDENTITY lock triggers 409 unless confirmLockedRuleOverride=true
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "UPDATE hidden_spec_documents SET content_markdown = '# Brand\nStatus: CONFIRMED', revision = 2 WHERE tenant_id = 'tenant-1711' AND project_id = ?1 AND spec_key = '02_BRAND_IDENTITY'",
            params![pid],
        )
        .unwrap();
    }
    let (st_lock, lock_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/stripe/apply"),
        &tok,
        Some(json!({ "mode": "apply", "confirmLockedRuleOverride": false })),
    )
    .await;
    assert_eq!(st_lock, StatusCode::CONFLICT);
    assert_eq!(lock_body["error"]["code"], "LOCKED_BRAND_RECEIPT_REQUIRED");

    let (st_ovr, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/stripe/apply"),
        &tok,
        Some(json!({ "mode": "apply", "confirmLockedRuleOverride": true })),
    )
    .await;
    assert_eq!(st_ovr, StatusCode::OK);

    // 5. DNA Audit + Reject arbitrary unverified Bearer + Reject invalid mode
    let (st_aud, aud_body) = send_json(
        &router,
        "POST",
        "/api/v1/design-systems/linear-app/audit",
        &tok,
        Some(json!({ "html": "<div class='dark:border-slate-800'>Lorem ipsum</div>" })),
    )
    .await;
    assert_eq!(st_aud, StatusCode::OK);
    assert!(aud_body["data"]["score"].as_u64().unwrap_or(100) < 100);

    let (st_bad_mode, bad_mode_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{pid}/design-systems/linear-app/apply"),
        &tok,
        Some(json!({ "mode": "dry-run" })),
    )
    .await;
    assert_eq!(st_bad_mode, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(bad_mode_body["error"]["code"], "INVALID_REQUEST");

    let bearer_req = Request::builder()
        .method("GET")
        .uri("/api/v1/design-systems")
        .header("host", "127.0.0.1:4170")
        .header("origin", "http://127.0.0.1:4170")
        .header("authorization", "Bearer arbitrary-fake-token")
        .body(Body::empty())
        .unwrap();
    let bearer_resp = router.clone().oneshot(bearer_req).await.unwrap();
    assert_eq!(bearer_resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn tc_17_11_05_brand_proposals_linked_design_system_and_clean_starter() {
    let tmp = TempDir::new().unwrap();
    let (state, router, pid, tok, _) = setup_app(&tmp);
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "UPDATE projects SET name = 'Linear Demo', product_brief = ?1 WHERE id = ?2",
            params![
                "[fe-dag:prompt_prd] # Blueprint **Focus:** AI Ops | :--- |",
                pid
            ],
        )
        .expect("update project brief");
    }

    let (st_bp, bp_body) = send_json(
        &router,
        "POST",
        "/api/v1/cognitive/brand-proposals",
        &tok,
        Some(json!({
            "projectId": pid,
            "referenceApps": ["Linear"],
            "themeModes": ["light", "night"],
            "locale": "vi"
        })),
    )
    .await;
    assert_eq!(st_bp, StatusCode::OK);
    let proposals = bp_body["data"]["proposals"].as_array().unwrap();
    assert_eq!(proposals.len(), 3);
    assert!(
        proposals[0]["brandName"]
            .as_str()
            .unwrap()
            .starts_with("Linear · "),
        "Expected Linear-grounded proposal name, got {:?}",
        proposals[0]["brandName"]
    );
    let rendered = bp_body["data"]["previewBundle"]["pages"][0]["renderedHtml"]
        .as_str()
        .unwrap();
    assert!(!rendered.contains("[fe-dag:prompt_prd]"));
    assert!(rendered.contains("starter-kpis"));
}
