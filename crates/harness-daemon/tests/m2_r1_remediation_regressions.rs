// @story m2-r1-remediation
use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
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
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let exp = Utc::now().timestamp() + 3600;

    let alpha_tok = format!("sess-rem-alpha-{}", Uuid::new_v4());
    state.auth.insert_session(
        alpha_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-alpha".into(),
            user_id: "designer-alpha".into(),
            role: "editor".into(),
        },
        exp,
    );

    let beta_tok = format!("sess-rem-beta-{}", Uuid::new_v4());
    state.auth.insert_session(
        beta_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-beta".into(),
            user_id: "designer-beta".into(),
            role: "editor".into(),
        },
        exp,
    );

    let router = build_router((*state).clone());
    (state, router, alpha_tok, beta_tok)
}

async fn send_json(
    router: &axum::Router,
    method: &str,
    uri: &str,
    tok: &str,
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

async fn create_project(router: &axum::Router, tok: &str, slug: &str, name: &str) -> String {
    let (st, res) = send_json(
        router,
        "POST",
        "/api/v1/projects",
        tok,
        Some(json!({
            "slug": slug,
            "name": name,
            "product_brief": "End-to-end verified product brief"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "create_project failed: {res}");
    res["id"].as_str().expect("project id").to_string()
}

#[tokio::test]
async fn it_m2_01_v44_cas_upload_allows_markdown_and_migrations_44_to_46_recorded() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, alpha_tok, _) = setup_daemon(&tmp);
    let project_id = create_project(&router, &alpha_tok, "cas-md-proj", "CAS Markdown").await;

    {
        let conn = state.registry.pool().connection().unwrap();
        let max_ver: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(
            max_ver >= 46,
            "Expected migrations V44..V46 applied, got max {max_ver}"
        );
        for v in [44i64, 45, 46] {
            let count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM schema_migrations WHERE version = ?1",
                    params![v],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(count, 1, "Missing schema_migrations version {v}");
        }
        let ux_tbl: Option<String> = conn
            .query_row(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_ux_patterns'",
                [],
                |r| r.get(0),
            )
            .ok();
        assert_eq!(ux_tbl.as_deref(), Some("project_ux_patterns"));
    }

    let md_bytes = b"# Architecture Notes\n\n- Zero external CDN dependencies\n";
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/api/v1/cas/upload?sessionId=sess-cas-md&projectId={project_id}&filename=notes.md"
                ))
                .header("host", "127.0.0.1:4170")
                .header("x-cowok-session-token", &alpha_tok)
                .header("content-type", "application/octet-stream")
                .body(Body::from(md_bytes.as_slice()))
                .unwrap(),
        )
        .await
        .unwrap();
    let st = resp.status();
    let out = resp.into_body().collect().await.unwrap().to_bytes();
    let body: serde_json::Value = serde_json::from_slice(&out).unwrap_or(serde_json::Value::Null);
    assert_eq!(
        st,
        StatusCode::CREATED,
        "Markdown CAS upload must succeed: {body}"
    );
    assert_eq!(body["fileExt"], json!("md"));
    assert_eq!(body["mimeType"], json!("text/markdown"));
}

#[tokio::test]
async fn it_m2_02_v45_qc_gate_tenant_isolated_and_blocks_fail_zero_p0_and_unverified() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, alpha_tok, _) = setup_daemon(&tmp);
    let project_id = create_project(&router, &alpha_tok, "qc-gate-rls", "QC Gate RLS").await;
    let now = Utc::now().timestamp_millis();

    // Seed a cross-tenant row for the same project_id under tenant-beta — must NEVER affect tenant-alpha!
    // Also seed a FAIL row with p0_count = 0 for tenant-alpha (via trigger backfill).
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO qc_gate_runs (
                id, tenant_id, project_id, target_kind, target_id, layout_sha1, viewports_json,
                verdict, p0_count, p1_count, ssim_score, issues_json, autofix_attempt, created_at
             ) VALUES (?1, 'tenant-beta', ?2, 'APP_SCREEN', 'rogue-screen', ?3, '[1440]', 'PASS', 0, 0, 1.0, '[]', 0, ?4)",
            params![Uuid::new_v4().to_string(), &project_id, "e".repeat(40), now + 9000],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO qc_gate_runs (
                id, project_id, target_kind, target_id, layout_sha1, viewports_json,
                verdict, p0_count, p1_count, ssim_score, issues_json, autofix_attempt, created_at
             ) VALUES (?1, ?2, 'APP_SCREEN', 'screen-fail-zero-p0', ?3, '[1440]', 'FAIL', 0, 2, 0.72, '[]', 0, ?4)",
            params![Uuid::new_v4().to_string(), &project_id, "a".repeat(40), now],
        )
        .unwrap();
    }

    let (st_block, res_block) = send_json(
        &router,
        "POST",
        "/api/v1/export/html-bundle",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "title": "Blocked FAIL Deck",
            "html": "<section data-slide=\"1\"><h1>Test</h1></section>",
            "overrideQcWarning": false
        })),
    )
    .await;
    assert_eq!(
        st_block,
        StatusCode::CONFLICT,
        "FAIL w/ p0=0 must block: {res_block}"
    );
    assert_eq!(res_block["error"], json!("QC_GATE_P0_BLOCKED"));

    let (st_override, res_override) = send_json(
        &router,
        "POST",
        "/api/v1/export/html-bundle",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "title": "Overridden FAIL Deck",
            "html": "<section data-slide=\"1\"><h1>Test</h1></section>",
            "overrideQcWarning": true
        })),
    )
    .await;
    assert_eq!(
        st_override,
        StatusCode::OK,
        "override must succeed: {res_override}"
    );
    assert_eq!(
        res_override["data"]["qcGateStatus"],
        json!("FAIL_OVERRIDDEN")
    );
    assert_eq!(res_override["data"]["qcOverrideAcknowledged"], json!(true));

    // Replace screen-fail-zero-p0 with UNVERIFIED_NO_BROWSER -> must ALSO block unless overridden!
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO qc_gate_runs (
                id, project_id, target_kind, target_id, layout_sha1, viewports_json,
                verdict, p0_count, p1_count, ssim_score, issues_json, autofix_attempt, created_at
             ) VALUES (?1, ?2, 'APP_SCREEN', 'screen-fail-zero-p0', ?3, '[1440]', 'UNVERIFIED_NO_BROWSER', 0, 0, NULL, '[]', 0, ?4)",
            params![Uuid::new_v4().to_string(), &project_id, "b".repeat(40), now + 1000],
        )
        .unwrap();
    }

    let (st_unv, res_unv) = send_json(
        &router,
        "POST",
        "/api/v1/export/html-bundle",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "title": "Blocked Unverified Deck",
            "html": "<section data-slide=\"1\"><h1>Test</h1></section>",
            "overrideQcWarning": false
        })),
    )
    .await;
    assert_eq!(
        st_unv,
        StatusCode::CONFLICT,
        "UNVERIFIED_NO_BROWSER must block: {res_unv}"
    );
    assert_eq!(res_unv["error"], json!("QC_GATE_UNVERIFIED_BLOCKED"));
}

#[tokio::test]
async fn it_m2_03_split_brain_sync_snapshot_export_and_developer_handoff_hydration() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, alpha_tok, _) = setup_daemon(&tmp);
    let project_id = create_project(&router, &alpha_tok, "split-brain-sync", "FinLedger").await;

    // 1. Update UX Patterns -> atomically writes project_ux_patterns + hidden_spec_documents + project_specs
    let (st_ux, res_ux) = send_json(
        &router,
        "PUT",
        "/api/v1/cognitive/ux-patterns",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "selectedNavigation": "Topbar + Drawer",
            "patterns": [{
                "patternId": "metric-line",
                "name": "Metric Line",
                "category": "analytics",
                "locked": true,
                "rationale": "Consistent treasury KPI header"
            }]
        })),
    )
    .await;
    assert_eq!(st_ux, StatusCode::OK, "put ux-patterns failed: {res_ux}");

    // 2. Generate brand proposals -> writes brand_proposal_snapshots + 02_BRAND_IDENTITY & 04_DESIGN_TOKENS
    let (st_bp, res_bp) = send_json(
        &router,
        "POST",
        "/api/v1/cognitive/brand-proposals",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "themeModes": ["warm", "dark"],
            "locale": "en"
        })),
    )
    .await;
    assert_eq!(st_bp, StatusCode::OK, "brand-proposals failed: {res_bp}");

    // Verify project_specs has synced 02_BRAND_IDENTITY.md, 04_DESIGN_TOKENS.md, 07_COMPONENT_REGISTRY.md
    {
        let conn = state.registry.pool().connection().unwrap();
        let synced_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_specs WHERE project_id = ?1 AND spec_key IN ('02_BRAND_IDENTITY.md', '04_DESIGN_TOKENS.md', '07_COMPONENT_REGISTRY.md')",
                params![&project_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            synced_count, 3,
            "hidden_spec_documents writes must sync to project_specs"
        );
    }

    // 3. Also seed 01_PRODUCT_BRIEF directly ONLY into hidden_spec_documents to verify snapshot export fallback
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO hidden_spec_documents (
                id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at
             ) VALUES (?1, 'tenant-alpha', ?2, '01_PRODUCT_BRIEF', 1, 'abc', '# FinLedger Overview\n\nCustom hidden-only brief.', 1000)
             ON CONFLICT(tenant_id, project_id, spec_key)
             DO UPDATE SET content_markdown = excluded.content_markdown, revision = revision + 1",
            params![Uuid::new_v4().to_string(), &project_id],
        )
        .unwrap();
    }

    // 4. Snapshot export MUST include synced specs + hidden-only fallback (never 404 NO_EXPORTABLE_FILES)
    let (st_snap, res_snap) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/snapshots/export"),
        &alpha_tok,
        Some(json!({ "includeTokens": true, "includeIcons": true })),
    )
    .await;
    assert_eq!(
        st_snap,
        StatusCode::OK,
        "snapshots/export failed: {res_snap}"
    );
    let included = res_snap["filesIncluded"].as_array().unwrap();
    assert!(included
        .iter()
        .any(|v| v == ".cowok-design/specs/01_PRODUCT_BRIEF.md"));
    assert!(included
        .iter()
        .any(|v| v == ".cowok-design/specs/04_DESIGN_TOKENS.md"));
    assert!(included
        .iter()
        .any(|v| v == ".cowok-design/specs/07_COMPONENT_REGISTRY.md"));

    // 5. Developer handoff without explicit tokens/specMarkdown must hydrate real brand tokens & 01_PRODUCT_BRIEF
    let (st_dev, res_dev) = send_json(
        &router,
        "POST",
        "/api/v1/export/developer-handoff",
        &alpha_tok,
        Some(json!({
            "projectId": project_id,
            "projectName": "FinLedger"
        })),
    )
    .await;
    assert_eq!(
        st_dev,
        StatusCode::OK,
        "developer-handoff failed: {res_dev}"
    );
    let files = res_dev["data"]["files"].as_array().unwrap();
    let spec_file = files.iter().find(|f| f["path"] == "SPEC.md").unwrap();
    let tokens_json_file = files
        .iter()
        .find(|f| f["path"] == "DESIGN_TOKENS.json")
        .unwrap();
    assert!(
        spec_file["content"]
            .as_str()
            .unwrap()
            .contains("Custom hidden-only brief."),
        "SPEC.md must hydrate from persisted 01_PRODUCT_BRIEF"
    );
    assert!(
        tokens_json_file["content"]
            .as_str()
            .unwrap()
            .contains("themeModes"),
        "DESIGN_TOKENS.json must hydrate from brand_proposal_snapshots"
    );
}

#[tokio::test]
async fn it_m2_04_mcp_export_and_specs_exports_all_nine_living_specs() {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, alpha_tok, _) = setup_daemon(&tmp);
    let project_id = create_project(&router, &alpha_tok, "mcp-9-specs", "MCP Specs").await;

    let (st, res) = send_json(
        &router,
        "POST",
        "/api/v1/mcp/rpc",
        &alpha_tok,
        Some(json!({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {
                "name": "cowok_export_and_specs",
                "arguments": { "project": project_id }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "mcp export_and_specs failed: {res}");
    assert!(res.get("error").is_none(), "rpc error: {res}");
    let sc = &res["result"]["structuredContent"];
    assert_eq!(sc["livingSpecCount"], json!(9));
    let specs = sc["livingSpecs"].as_array().unwrap();
    assert_eq!(specs.len(), 9);
    assert_eq!(specs[0]["specKey"], json!("01_PRODUCT_BRIEF"));
    assert_eq!(specs[8]["specKey"], json!("09_QA_ACCEPTANCE"));
}
