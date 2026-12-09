// @story 16.4
// @implements AC-01, AC-02, AC-03 (GET /api/v1/craft/lessons, GET /api/v1/craft/lessons/:slug & GET /api/v1/skills/catalog Governance Metadata)

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::{DaemonAuthState, FlowPrincipal};
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::Value;
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("harness-daemon resides at crates/harness-daemon")
        .to_path_buf()
}

fn setup_daemon() -> (tempfile::TempDir, Router, String, String) {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design").join("daemon-16-4.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_id = "44444444-4444-4444-8444-444444444444".to_string();
    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-a', 'proj-164', 'Story 16.4 Proj', ?2, '', 'ACTIVE', 1000, 1000)",
            params![project_id, repo_root().to_string_lossy().as_ref()],
        )
        .expect("seed project");
    }

    let auth =
        DaemonAuthState::from_registry_root_with_pool(dir.path(), Some(registry.pool().clone()));
    let tok = "cwk_sess_164_editor_a".to_string();
    auth.insert_session(
        tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-a".to_string(),
            user_id: "user-a".to_string(),
            role: "editor".to_string(),
        },
        Utc::now().timestamp() + 3600,
    );

    let state = DaemonAppState::with_auth(registry, "127.0.0.1".to_string(), 4170, auth);
    let router = build_router(state);
    (dir, router, tok, project_id)
}

async fn send_get(app: &Router, uri: &str, tok: Option<&str>) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header("host", "127.0.0.1:4170");
    if let Some(t) = tok {
        builder = builder.header("x-cowok-session-token", t);
    }
    let req = builder.body(Body::empty()).expect("request");
    let resp = app.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

#[tokio::test]
async fn craft_lessons_endpoint_requires_auth_lists_all_15_lessons_and_serves_detail() {
    let (_dir, app, tok, _project_id) = setup_daemon();

    // Unauthenticated rejected
    let (unauth_status, _) = send_get(&app, "/api/v1/craft/lessons", None).await;
    assert_eq!(unauth_status, StatusCode::UNAUTHORIZED);

    // Authenticated returns all craft lessons (>= 17 baseline + Story 17.4 additions) with frontmatter metadata and Zone-1 SHA
    let (status, body) = send_get(&app, "/api/v1/craft/lessons", Some(&tok)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
    let lessons = body["data"]["lessons"].as_array().expect("lessons array");
    assert!(
        lessons.len() >= 17,
        "must return at least the 17 baseline craft lessons"
    );
    assert!(
        lessons
            .iter()
            .any(|l| l["slug"] == "16-tactile-microinteractions"),
        "Lesson 16 tactile microinteractions must be present"
    );
    let zone1_sha = body["data"]["tier1IndexSha256"].as_str().unwrap();
    assert_eq!(zone1_sha.len(), 64);

    let first = &lessons[0];
    assert!(first["slug"].as_str().unwrap().starts_with("01-"));
    assert!(!first["description"].as_str().unwrap().is_empty());
    assert_eq!(first["stageAffinity"], "phase-0");
    assert_eq!(first["userGuideVisible"], true);

    // Filter by stageAffinity
    let (filter_status, filter_body) = send_get(
        &app,
        "/api/v1/craft/lessons?stageAffinity=phase-0",
        Some(&tok),
    )
    .await;
    assert_eq!(filter_status, StatusCode::OK);
    let filtered = filter_body["data"]["lessons"].as_array().unwrap();
    assert!(!filtered.is_empty());
    assert!(filtered.iter().all(|l| l["stageAffinity"] == "phase-0"));

    // Detail endpoint reads sanitized Markdown and rejects traversal
    let (detail_status, detail_body) = send_get(
        &app,
        "/api/v1/craft/lessons/01-standard-app-core-anatomy",
        Some(&tok),
    )
    .await;
    assert_eq!(detail_status, StatusCode::OK);
    assert!(detail_body["data"]["markdown"]
        .as_str()
        .unwrap()
        .contains("Lesson 01"));

    let (trav_status, _) =
        send_get(&app, "/api/v1/craft/lessons/..%2Fplugin.json", Some(&tok)).await;
    assert_eq!(trav_status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn skills_catalog_exposes_3_tier_governance_hyperframes_fallback_and_sceneview_opt_in() {
    let (_dir, app, tok, project_id) = setup_daemon();

    let (status_base, body_base) = send_get(
        &app,
        &format!("/api/v1/skills/catalog?projectId={project_id}"),
        Some(&tok),
    )
    .await;
    assert_eq!(status_base, StatusCode::OK);
    let base_hash = body_base["data"]["tier1IndexSha256"]
        .as_str()
        .unwrap()
        .to_string();
    let peers = body_base["data"]["optionalPeers"].as_array().unwrap();

    let hf = peers
        .iter()
        .find(|p| p["packId"] == "hyperframes-peer")
        .expect("hyperframes-peer must be exposed");
    assert_eq!(hf["governanceTier"], "EXTERNAL_CLI_PEER");
    assert_eq!(hf["cliBinary"], "hyperframes");
    assert_eq!(hf["versionPin"], "0.4.0");
    assert_eq!(hf["peerStatus"]["fallbackActive"], true);
    assert_eq!(
        hf["peerStatus"]["fallbackLabel"],
        "hyperframes CLI missing — using CSS/DOM storyboard fallback"
    );

    let sv = peers
        .iter()
        .find(|p| p["packId"] == "sceneview-web")
        .expect("sceneview-web must be exposed");
    assert_eq!(sv["governanceTier"], "OPT_IN_SPECIALIST");
    assert_eq!(sv["defaultOptIn"], false);
    assert_eq!(sv["optInEnabled"], false);

    // Enabling sceneview-web opt-in keeps Zone-1 tier1IndexSha256 invariant
    let (status_opt, body_opt) = send_get(
        &app,
        &format!("/api/v1/skills/catalog?projectId={project_id}&includeSceneviewWeb=true"),
        Some(&tok),
    )
    .await;
    assert_eq!(status_opt, StatusCode::OK);
    assert_eq!(
        body_opt["data"]["tier1IndexSha256"].as_str().unwrap(),
        base_hash
    );
    let sv_opt = body_opt["data"]["optionalPeers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["packId"] == "sceneview-web")
        .unwrap();
    assert_eq!(sv_opt["optInEnabled"], true);
}
