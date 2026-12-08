// @story 17.11
// @implements Wave1-4 (Unified Phase-Aware JIT, Intent-Only Routing, MCP Catalog Discover, DE Tool Bridge, SuperAdmin aiOpsHealth & Tenant Isolation)
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::{DaemonAuthState, FlowPrincipal};
use harness_daemon::routes::bot_fleet::resolve_design_craft_cli_script;
#[cfg(feature = "cloud-control-plane")]
use harness_daemon::routes::cloud_admin_auth::{
    issue_admin_session_token, AdminSessionClaims, CloudAdminRole,
};
use harness_daemon::routes::orchestrator::compile_orchestrator_turn_prompt_with_trace;
use harness_daemon::routes::support_telemetry::{
    classify_jit_skill_hit, record_daemon_crash_nonblocking,
};
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use plugin_host::UnifiedSkillCatalog;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;
use uuid::Uuid;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("harness-daemon resides at crates/harness-daemon")
        .to_path_buf()
}

fn setup_daemon() -> (
    tempfile::TempDir,
    Arc<DaemonAppState>,
    Router,
    String,
    String,
    String,
) {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design").join("daemon-17-11.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_a = Uuid::new_v4().to_string();
    let now_ms = Utc::now().timestamp_millis();
    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-a', 'proj-1711-a', 'Story 17.11 Proj A', ?2, '', 'ACTIVE', ?3, ?3)",
            params![project_a, dir.path().to_string_lossy().as_ref(), now_ms],
        )
        .expect("seed project a");
    }

    let auth =
        DaemonAuthState::from_registry_root_with_pool(dir.path(), Some(registry.pool().clone()));
    let tok_a = format!("cwk_sess_1711_a_{}", Uuid::new_v4().simple());
    auth.insert_session(
        tok_a.clone(),
        FlowPrincipal {
            tenant_id: "tenant-a".to_string(),
            user_id: "user-a".to_string(),
            role: "editor".to_string(),
        },
        Utc::now().timestamp() + 3600,
    );
    let tok_b = format!("cwk_sess_1711_b_{}", Uuid::new_v4().simple());
    auth.insert_session(
        tok_b.clone(),
        FlowPrincipal {
            tenant_id: "tenant-b".to_string(),
            user_id: "user-b".to_string(),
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
    (dir, state, router, tok_a, tok_b, project_a)
}

async fn send_req(
    app: &Router,
    method: Method,
    uri: &str,
    tok: Option<&str>,
    extra_header: Option<(&str, &str)>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("content-type", "application/json");
    if let Some(t) = tok {
        builder = builder.header("x-cowok-session-token", t);
    }
    if let Some((hk, hv)) = extra_header {
        builder = builder.header(hk, hv);
    }
    let req = if let Some(json_body) = body {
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

#[test]
fn intent_only_routing_ignores_pasted_html_and_enforces_jit_cap() {
    let raw_turn = "Sửa giúp nút Submit bị lệch padding trên mobile.\n\n```html\n<section class=\"chart kpi-revenue-card webgl shader threejs\">\n  <div style=\"background: oklch(0.7 0.2 250)\">chart shader gl_Position</div>\n</section>\n```";
    let intent = UnifiedSkillCatalog::extract_routing_intent(raw_turn);
    assert!(
        intent.contains("Sửa giúp nút Submit"),
        "expected user instruction preserved, got: {intent}"
    );
    assert!(
        !intent.contains("gl_Position") && !intent.contains("kpi-revenue-card"),
        "fenced HTML/CSS code block must be stripped before skill routing, got: {intent}"
    );

    let (_dir, state, _router, _tok_a, _tok_b, project_a) = setup_daemon();
    let (p1, c1, t1) = compile_orchestrator_turn_prompt_with_trace(
        &state,
        "tenant-a",
        &project_a,
        "Design an interactive coastal weather observatory website with layered atmosphere and motion",
        Vec::new(),
    );
    let (p2, c2, t2) = compile_orchestrator_turn_prompt_with_trace(
        &state,
        "tenant-a",
        &project_a,
        "Sửa lỗi CSS overflow trên màn hình mobile 390px bị kẹt thanh cuộn ngang",
        Vec::new(),
    );
    assert_eq!(
        c1.zone1_prefix_sha256, c2.zone1_prefix_sha256,
        "Zone-1 static prefix SHA-256 must remain 100% invariant across turns"
    );
    assert!(
        t1.jit_bytes <= 18_500 && t2.jit_bytes <= 18_500,
        "JIT budget must stay within 18k char cap: t1={} t2={}",
        t1.jit_bytes,
        t2.jit_bytes
    );
    assert!(
        !p1.is_empty() && !p2.is_empty(),
        "compiled prompts must be non-empty"
    );
    assert!(
        t1.activated_skills.len() <= 6 && t2.activated_skills.len() <= 4,
        "activated skills should be phase-capped cleanly: t1={:?} t2={:?}",
        t1.activated_skills,
        t2.activated_skills
    );
}

#[tokio::test]
async fn cowok_discover_indexes_craft_recipes_inspiration_sources_and_v11_archetypes() {
    let (_dir, _state, router, tok_a, _tok_b, project_a) = setup_daemon();

    let (st_rec, body_rec) = send_req(
        &router,
        Method::POST,
        "/api/v1/mcp/rpc",
        Some(&tok_a),
        Some(("x-cowok-project-id", &project_a)),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "cowok_discover",
                "arguments": { "category": "recipes", "query": "" }
            }
        })),
    )
    .await;
    assert_eq!(st_rec, StatusCode::OK, "recipes rpc: {body_rec}");
    let rec_matches = body_rec["result"]["structuredContent"]["matches"]
        .as_array()
        .expect("recipes matches array");
    assert!(
        rec_matches
            .iter()
            .any(|m| m["kind"].as_str() == Some("craft_recipe")),
        "expected craft-recipes.json indexed in cowok_discover(recipes), got: {rec_matches:?}"
    );

    let (st_ref, body_ref) = send_req(
        &router,
        Method::POST,
        "/api/v1/mcp/rpc",
        Some(&tok_a),
        Some(("x-cowok-project-id", &project_a)),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "cowok_discover",
                "arguments": { "category": "references", "query": "" }
            }
        })),
    )
    .await;
    assert_eq!(st_ref, StatusCode::OK, "references rpc: {body_ref}");
    let ref_matches = body_ref["result"]["structuredContent"]["matches"]
        .as_array()
        .expect("references matches array");
    let v11_refs: Vec<&Value> = ref_matches
        .iter()
        .filter(|m| m["kind"].as_str() == Some("reference"))
        .collect();
    assert!(!v11_refs.is_empty(), "expected reference-archetypes items");
    for r in &v11_refs {
        assert!(
            r["title"].as_str().is_some_and(|s| !s.trim().is_empty()),
            "v1.1 archetype title must not be null/empty: {r}"
        );
        assert!(
            r["summary"].as_str().is_some_and(|s| !s.trim().is_empty()),
            "v1.1 archetype summary must not be null/empty: {r}"
        );
    }
    assert!(
        ref_matches
            .iter()
            .any(|m| m["kind"].as_str() == Some("inspiration_source")),
        "expected inspirationSources indexed under category=references: {ref_matches:?}"
    );

    let (st_tools, body_tools) = send_req(
        &router,
        Method::POST,
        "/api/v1/mcp/rpc",
        Some(&tok_a),
        Some(("x-project-id", &project_a)),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "cowok_discover",
                "arguments": { "category": "tools", "query": "de-chart-scaffold de-diagram-scaffold" }
            }
        })),
    )
    .await;
    assert_eq!(st_tools, StatusCode::OK, "tools rpc: {body_tools}");
    let tool_matches = body_tools["result"]["structuredContent"]["matches"]
        .as_array()
        .expect("tools matches array");
    assert!(
        tool_matches.iter().any(|m| {
            m["kind"].as_str() == Some("cli_tool")
                && m["name"].as_str() == Some("de-chart-scaffold")
                && m["inputSchemaHint"].as_str().is_some_and(|s| s.contains("items"))
        }),
        "expected de-chart-scaffold with inputSchemaHint in cowok_discover(tools): {tool_matches:?}"
    );
    assert!(
        tool_matches.iter().any(|m| {
            m["kind"].as_str() == Some("cli_tool")
                && m["name"].as_str() == Some("de-diagram-scaffold")
        }),
        "expected de-diagram-scaffold in cowok_discover(tools): {tool_matches:?}"
    );
}

#[tokio::test]
async fn de_cli_bridge_and_telemetry_helpers_ground_truth() {
    let root = repo_root();
    let resolved = resolve_design_craft_cli_script(&root);
    assert!(
        resolved.is_some(),
        "resolve_design_craft_cli_script must find packages/design-craft/bin/design-craft.mjs"
    );

    let (unused_kind, unused_applied) = classify_jit_skill_hit(
        "19-webgl-canvas-shaders-and-media-prep",
        "<div>Static HTML paragraph with plain text and button</div>",
        false,
    );
    assert_eq!(unused_kind, "injected_unused");
    assert_eq!(unused_applied, 0);

    let (hit_kind, hit_applied) = classify_jit_skill_hit(
        "19-webgl-canvas-shaders-and-media-prep",
        "<canvas id=\"fx\"></canvas><script>requestAnimationFrame(draw); // gl_FragColor webgl</script>",
        false,
    );
    assert_eq!(hit_kind, "first_try_hit");
    assert_eq!(hit_applied, 1);

    let (_dir, state, _router, _tok_a, _tok_b, _project_a) = setup_daemon();
    record_daemon_crash_nonblocking(
        state.registry.pool(),
        "TEST_FP_17_11",
        "synthetic crash check",
        "no user PII sk-secret-12345",
    );
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    let conn = state.registry.pool().connection().expect("conn");
    let crash_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cloud_crash_groups WHERE fingerprint = 'TEST_FP_17_11'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    assert!(crash_count >= 1, "expected cloud_crash_groups row inserted");

    let sample_trace = harness_daemon::routes::orchestrator::SkillTraceSummary {
        catalog_sha256: "abc".to_string(),
        zone1_prefix_sha256: "pref123".to_string(),
        total_catalog_skills: 24,
        activated_skills: vec![],
        tier2_loaded_count: 1,
        tier3_ref_count: 1,
        lessons_loaded: vec!["19-webgl-canvas-shaders-and-media-prep".to_string()],
        history_turns: 0,
        compaction_applied: false,
        prompt_mode: "autonomous".to_string(),
        jit_bytes: 2048,
        jit_phase: "build".to_string(),
    };
    harness_daemon::routes::bot_fleet::record_context_assembly_telemetry_nonblocking(
        state.registry.pool(),
        "tenant-a",
        &_project_a,
        "Generate interactive alpine lake glass shader",
        Some(&sample_trace),
        120,
    );
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    let ctx_cnt: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM context_assembly_telemetry WHERE project_id = ?1",
            params![&_project_a],
            |r| r.get(0),
        )
        .unwrap_or(0);
    assert!(
        ctx_cnt >= 1,
        "expected context_assembly_telemetry row inserted"
    );
}

#[tokio::test]
async fn deliverables_and_session_creation_enforce_tenant_isolation() {
    let (_dir, state, router, tok_a, tok_b, project_a) = setup_daemon();
    let now_ms = Utc::now().timestamp_millis();
    let cap_id = Uuid::new_v4().to_string();
    let doc_id = Uuid::new_v4().to_string();
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO deliverable_capsules (id, tenant_id, project_id, kind, slug, title, html_relpath, blueprint_relpath, artifact_manifest_relpath, created_at, updated_at)
             VALUES (?1, 'tenant-a', ?2, 'website', 'web-a', 'Website A', 'websites/web-a/site.html', '.cowok-design/deliverables/website/web-a/BLUEPRINT.md', '.cowok-design/deliverables/website/web-a/artifact.json', ?3, ?3)",
            params![cap_id, project_a, now_ms],
        )
        .expect("seed capsule a");
        conn.execute(
            "INSERT INTO deliverable_spec_documents (id, tenant_id, capsule_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at)
             VALUES (?1, 'tenant-a', ?2, ?3, 'BLUEPRINT.md', 1, 'sha1', '# Blueprint A', ?4)",
            params![doc_id, cap_id, project_a, now_ms],
        )
        .expect("seed doc a");
    }

    // Tenant B attempts to overwrite Tenant A's deliverable spec
    let (st_x, _) = send_req(
        &router,
        Method::PUT,
        &format!("/api/v1/projects/{project_a}/deliverables/{cap_id}/specs/BLUEPRINT.md"),
        Some(&tok_b),
        None,
        Some(json!({
            "expectedRevision": 1,
            "contentMarkdown": "# Hijacked by B"
        })),
    )
    .await;
    assert!(
        st_x == StatusCode::FORBIDDEN || st_x == StatusCode::NOT_FOUND,
        "Cross-tenant PUT must be rejected with 403 or 404, got {st_x}"
    );
    {
        let conn = state.registry.pool().connection().expect("conn");
        let (rev, md): (i64, String) = conn
            .query_row(
                "SELECT revision, content_markdown FROM deliverable_spec_documents WHERE id = ?1",
                params![doc_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("read doc a");
        assert_eq!(rev, 1);
        assert_eq!(md, "# Blueprint A");
    }

    // Tenant A seeds standalone chat session, Tenant B must not see it via SELECT
    let shared_sid = format!("sess-iso-{}", Uuid::new_v4().simple());
    let (st_sa, _) = send_req(
        &router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        Some(&tok_a),
        None,
        Some(json!({ "id": shared_sid, "title": "Tenant A Session" })),
    )
    .await;
    assert_eq!(st_sa, StatusCode::CREATED);

    let (st_sb, _) = send_req(
        &router,
        Method::POST,
        "/api/v1/chat-sessions/standalone",
        Some(&tok_b),
        None,
        Some(json!({ "id": shared_sid, "title": "Tenant B Collision" })),
    )
    .await;
    assert_ne!(
        st_sb,
        StatusCode::CREATED,
        "Tenant B must not overwrite Tenant A's session"
    );
}

#[cfg(feature = "cloud-control-plane")]
#[tokio::test]
async fn superadmin_harness_diagnostics_returns_live_ai_ops_health() {
    let (_dir, state, router, _tok_a, _tok_b, project_a) = setup_daemon();
    let now_ms = Utc::now().timestamp_millis();
    {
        let conn = state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO harness_plugin_usage_events (
                id, tenant_id, project_id, session_id, stage_name, entity_kind, entity_id,
                visibility_bucket, jit_hit_kind, applied_to_output, tokens_in, tokens_out, cached_tokens, latency_ms, created_at
             ) VALUES ('evt-bf-1', 'tenant-a', ?1, 'sess-bf-1', 'BOT_FLEET', 'skill', 'creative-direction',
                       'official_catalog', 'first_try_hit', 1, 1450, 820, 400, 310, ?2)",
            params![project_a, now_ms],
        )
        .expect("seed bot_fleet telemetry");
    }

    let admin_tok = issue_admin_session_token(&AdminSessionClaims {
        jti: Uuid::new_v4().to_string(),
        subject: "oidc:superadmin-1711".to_string(),
        email: "ops-1711@cowok.design".to_string(),
        role: CloudAdminRole::SuperAdmin,
        mfa_verified: true,
        oidc_provider: "google".to_string(),
        issued_at: Utc::now().timestamp(),
        expires_at: Utc::now().timestamp() + 3600,
    })
    .expect("admin token");

    let (st, body) = send_req(
        &router,
        Method::GET,
        "/api/v1/superadmin/telemetry/harness-diagnostics",
        None,
        Some(("x-admin-session", &admin_tok)),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "admin diagnostics: {body}");
    let ai_ops = &body["data"]["aiOpsHealth"];
    assert_eq!(ai_ops["botFleetEvents"], 1);
    assert_eq!(ai_ops["wiringChecks"]["craftRecipesIndexed"], true);
    assert_eq!(ai_ops["wiringChecks"]["referenceArchetypesHealthy"], true);
    assert_eq!(ai_ops["wiringChecks"]["deToolBridgeReady"], true);
    assert_eq!(ai_ops["wiringChecks"]["botFleetTelemetryWired"], true);
}
