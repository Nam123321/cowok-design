// @story 17.5
// @implements AC-01, AC-04, AC-05 (HTTP Idempotency, Cross-Tenant/Capsule Ownership, and O_NOFOLLOW Asset Content Fetch)

use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use base64::Engine as _;
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::json;
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_daemon(tmp: &TempDir) -> (Arc<DaemonAppState>, axum::Router, String, String) {
    let db_path = tmp.path().join(".cowok-design/story_17_5_prep_lab.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let tok_a = format!("sess-175-a-{}", Uuid::new_v4());
    let tok_b = format!("sess-175-b-{}", Uuid::new_v4());
    let exp = Utc::now().timestamp() + 3600;
    state.auth.insert_session(
        tok_a.clone(),
        FlowPrincipal {
            tenant_id: "tenant-175-a".into(),
            user_id: "designer-a".into(),
            role: "editor".into(),
        },
        exp,
    );
    state.auth.insert_session(
        tok_b.clone(),
        FlowPrincipal {
            tenant_id: "tenant-175-b".into(),
            user_id: "designer-b".into(),
            role: "editor".into(),
        },
        exp,
    );
    let router = build_router((*state).clone());
    (state, router, tok_a, tok_b)
}

async fn send_req(
    router: &axum::Router,
    method: &str,
    uri: &str,
    tok: &str,
    body: Option<serde_json::Value>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let raw = body
        .map(|v| serde_json::to_vec(&v).unwrap())
        .unwrap_or_default();
    let mut b = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", tok);
    if !raw.is_empty() {
        b = b.header("content-type", "application/json");
    }
    let resp = router
        .clone()
        .oneshot(b.body(Body::from(raw)).unwrap())
        .await
        .unwrap();
    let st = resp.status();
    let hdrs = resp.headers().clone();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (st, hdrs, bytes)
}

#[tokio::test]
async fn prep_lab_http_idempotent_replay_capsule_fence_and_tenant_isolated_content_download() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, tok_a, tok_b) = setup_daemon(&tmp);

    let (st_proj, _, raw_proj) = send_req(
        &router,
        "POST",
        "/api/v1/projects",
        &tok_a,
        Some(json!({
            "slug": "proj-175-a",
            "name": "Story 17.5 Prep Lab",
            "product_brief": "Story 17.5 HTTP contract verification",
            "workspace_root": tmp.path().to_string_lossy(),
        })),
    )
    .await;
    assert!(
        st_proj.is_success(),
        "project create failed: {st_proj} body={}",
        String::from_utf8_lossy(&raw_proj)
    );
    let proj_json: serde_json::Value = serde_json::from_slice(&raw_proj).unwrap();
    let proj_id = proj_json["id"].as_str().expect("project id");

    let sample_png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
    let png_b64 = base64::engine::general_purpose::STANDARD.encode(&sample_png);
    let upsert_body = json!({
        "slotId": "hero-cutout",
        "prepMode": "cutout",
        "producerKind": "user_upload",
        "contentBase64": png_b64,
        "widthPx": 256,
        "heightPx": 256,
        "focalAnchor": { "x": 0.5, "y": 0.5, "radius": 0.3 }
    });

    // 1. First upsert
    let (st1, _, b1) = send_req(
        &router,
        "POST",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets"),
        &tok_a,
        Some(upsert_body.clone()),
    )
    .await;
    assert_eq!(
        st1,
        StatusCode::OK,
        "first upsert failed: {}",
        String::from_utf8_lossy(&b1)
    );
    let j1: serde_json::Value = serde_json::from_slice(&b1).unwrap();
    let asset_id_1 = j1["data"]["asset"]["id"].as_str().unwrap().to_string();

    // 2. Idempotent retry returns the same asset id with COUNT(*) = 1
    let (st2, _, b2) = send_req(
        &router,
        "POST",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets"),
        &tok_a,
        Some(upsert_body),
    )
    .await;
    assert_eq!(st2, StatusCode::OK);
    let j2: serde_json::Value = serde_json::from_slice(&b2).unwrap();
    assert_eq!(j2["data"]["asset"]["id"].as_str().unwrap(), asset_id_1);

    let count: i64 = state
        .registry
        .pool()
        .connection()
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM prep_lab_assets WHERE project_id = ?1",
            params![proj_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1, "idempotent replay must not duplicate rows");

    // 3. Binary content reload returns exact PNG bytes + nosniff
    let (st_c, hdrs_c, bytes_c) = send_req(
        &router,
        "GET",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets/{asset_id_1}/content"),
        &tok_a,
        None,
    )
    .await;
    assert_eq!(st_c, StatusCode::OK);
    assert_eq!(bytes_c, sample_png);
    assert_eq!(
        hdrs_c
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );

    // 4. Cross-tenant access fails closed with 403/404 and never leaks bytes
    let (st_x, _, _) = send_req(
        &router,
        "GET",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets/{asset_id_1}/content"),
        &tok_b,
        None,
    )
    .await;
    assert!(st_x == StatusCode::FORBIDDEN || st_x == StatusCode::NOT_FOUND);

    // 5. Missing/foreign capsuleId rejected with 404 CAPSULE_NOT_FOUND
    let (st_cap, _, b_cap) = send_req(
        &router,
        "POST",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets"),
        &tok_a,
        Some(json!({
            "capsuleId": "nonexistent-capsule",
            "prepMode": "cutout",
            "producerKind": "user_upload",
            "contentBase64": png_b64,
            "widthPx": 256,
            "heightPx": 256
        })),
    )
    .await;
    assert_eq!(
        st_cap,
        StatusCode::NOT_FOUND,
        "{}",
        String::from_utf8_lossy(&b_cap)
    );

    // 6. Non-object paramsJson rejected with 422 INVALID_PARAMS_JSON
    let (st_bad_params, _, b_bad_params) = send_req(
        &router,
        "POST",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets"),
        &tok_a,
        Some(json!({
            "prepMode": "cutout",
            "producerKind": "user_upload",
            "contentBase64": png_b64,
            "widthPx": 256,
            "heightPx": 256,
            "paramsJson": []
        })),
    )
    .await;
    assert_eq!(
        st_bad_params,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        String::from_utf8_lossy(&b_bad_params)
    );

    // 7. Whitespace capsuleId normalized to None before persistence
    let (st_ws_cap, _, b_ws_cap) = send_req(
        &router,
        "POST",
        &format!("/api/v1/projects/{proj_id}/prep-lab/assets"),
        &tok_a,
        Some(json!({
            "capsuleId": "   ",
            "prepMode": "glass",
            "producerKind": "user_upload",
            "contentBase64": png_b64,
            "widthPx": 256,
            "heightPx": 256
        })),
    )
    .await;
    assert_eq!(
        st_ws_cap,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&b_ws_cap)
    );
    let j_ws_cap: serde_json::Value = serde_json::from_slice(&b_ws_cap).unwrap();
    assert!(
        j_ws_cap["data"]["asset"]["capsuleId"].is_null(),
        "whitespace capsuleId must normalize to null"
    );
}
