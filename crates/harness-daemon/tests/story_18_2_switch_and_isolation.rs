// @story 18.2
// @implements Wave 2 (V56 Switch Adapter, Session/Portal Isolation, 3-Way Spec SSOT & Overwrite Guard)
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use bot_fleet::byok_gateway::{
    build_provider_wire_payload_with_context, dehydrate_aged_vision_parts,
    extract_native_tool_calls_from_provider_json, extract_provider_opaque_blocks_from_json,
    normalize_openai_tool_call_id, WireToolCall, WireToolDefinition,
};
use bot_fleet::{ByokWireContext, CacheStrategy, VisionMediaPart, WireTurnMessage};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::bot_fleet::{
    build_active_wire_tool_definitions, load_byok_wire_history_turns,
    persist_session_turns_and_messages,
};
use harness_daemon::routes::cognitive_studio::{
    load_project_sketch_pages_for_portal_in_session, reconcile_three_way_spec_ssot_in_tx,
};
use harness_daemon::routes::mcp_sqlite_backend::{
    deterministic_node_uuid, SqliteMcpWorkspaceBackend,
};
use harness_daemon::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use mcp_gateway::McpWorkspaceBackend;
use rusqlite::{params, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

struct TestCtx {
    _tmp: TempDir,
    state: Arc<DaemonAppState>,
    router: Router,
    token: String,
    tenant_id: String,
    project_id: String,
}

fn setup_test_ctx() -> TestCtx {
    let tmp = TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let state = Arc::new(DaemonAppState::new(registry, "127.0.0.1".into(), 4181));
    let tenant_id = "tenant-18-2".to_string();
    let project_id = Uuid::new_v4().to_string();
    let ws = tmp
        .path()
        .canonicalize()
        .expect("canon")
        .display()
        .to_string();
    let now = Utc::now().timestamp_millis();
    let conn = pool.connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'Wave 2 Studio', ?4, 'Switch adapter & isolation workspace', 'ACTIVE', ?5, ?5)",
        params![project_id, tenant_id, format!("wave2-{}", &project_id[..8]), ws, now],
    )
    .expect("seed project");
    let token = format!("sess-18-2-{}", Uuid::new_v4());
    state.auth.insert_session(
        token.clone(),
        FlowPrincipal {
            tenant_id: tenant_id.clone(),
            user_id: "user-18-2".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    TestCtx {
        _tmp: tmp,
        state,
        router,
        token,
        tenant_id,
        project_id,
    }
}

async fn send_json(
    router: &Router,
    method: Method,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req_builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4181")
        .header("origin", "http://127.0.0.1:4181")
        .header("x-cowok-session-token", token)
        .header("content-type", "application/json");
    let body_bytes = body
        .map(|b| Body::from(b.to_string()))
        .unwrap_or_else(Body::empty);
    let resp = router
        .clone()
        .oneshot(req_builder.body(body_bytes).expect("build request"))
        .await
        .expect("execute request");
    let status = resp.status();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .expect("collect")
        .to_bytes();
    let json: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes) }));
    (status, json)
}

#[test]
fn v56_migration_adds_session_and_opaque_block_columns_with_checksum() {
    let ctx = setup_test_ctx();
    let conn = ctx.state.registry.pool().connection().expect("conn");

    let patch_session_col: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('screen_artifact_patches') WHERE name = 'session_id'",
            [],
            |r| r.get(0),
        )
        .expect("pragma patch session_id");
    assert_eq!(patch_session_col, 1);

    let turn_opaque_col: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('session_turns') WHERE name = 'provider_opaque_blocks_json'",
            [],
            |r| r.get(0),
        )
        .expect("pragma turn opaque");
    assert_eq!(turn_opaque_col, 1);

    let v56_sha: String = conn
        .query_row(
            "SELECT checksum_sha256 FROM schema_migrations WHERE version = 56",
            [],
            |r| r.get(0),
        )
        .expect("v56 schema_migrations row");
    assert_eq!(v56_sha, spec_registry::pool::v56_migration_checksum());
}

#[test]
fn a_to_b_to_a_switch_back_persists_opaque_blocks_and_normalizes_openai_and_gemini() {
    let ctx = setup_test_ctx();
    let conn = ctx.state.registry.pool().connection().expect("conn");
    let sid = format!("sess-switch-{}", &Uuid::new_v4().to_string()[..8]);
    let now = Utc::now().timestamp_millis();

    conn.execute(
        "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'Switch Session', 'claude', ?4, ?4)",
        params![sid, ctx.tenant_id, ctx.project_id, now],
    )
    .expect("seed chat session");

    let claude_resp = json!({
        "content": [
            { "type": "thinking", "thinking": "Step A thought", "signature": "sig-claude-A-999" },
            { "type": "text", "text": "Created layout A" },
            { "type": "tool_use", "id": "toolu_01ABC", "name": "cowok_screen_studio", "input": { "action": "list" } }
        ]
    });
    let claude_opaque = extract_provider_opaque_blocks_from_json("claude", &claude_resp);
    let claude_calls = extract_native_tool_calls_from_provider_json("claude", &claude_resp);
    assert_eq!(claude_opaque.len(), 1);
    assert_eq!(claude_calls.len(), 1);

    conn.execute(
        "INSERT INTO session_turns (
            id, tenant_id, project_id, session_id, seq_no, branch_epoch,
            role, provider_id, model_id, content_text, provider_opaque_blocks_json, tool_calls_json, created_at_ms
         ) VALUES (?1, ?2, ?3, ?4, 1, 1, 'assistant', 'claude', 'claude-sonnet-4-5', 'Created layout A', ?5, ?6, ?7)",
        params![
            Uuid::new_v4().to_string(),
            ctx.tenant_id,
            ctx.project_id,
            sid,
            serde_json::to_string(&claude_opaque).unwrap(),
            serde_json::to_string(&claude_calls).unwrap(),
            now,
        ],
    )
    .expect("persist A opaque blocks");

    let gem_resp = json!({
        "candidates": [{
            "content": {
                "parts": [
                    { "thought": true, "text": "Foreign B thought", "thoughtSignature": "gem-sig-B-777" },
                    { "text": "Added dark card" }
                ]
            }
        }]
    });
    let gem_opaque = extract_provider_opaque_blocks_from_json("gemini", &gem_resp);
    assert_eq!(gem_opaque.len(), 1);

    let wire_turns = vec![
        WireTurnMessage {
            role: "user".into(),
            content: "Turn 1: design billing".into(),
            cas_media_refs: vec!["cas://sha256/agedref01".into()],
            inline_media: vec![VisionMediaPart {
                mime_type: "image/png".into(),
                base64_data: "AGED_INLINE_BASE64_SHOULD_BE_STRIPPED".into(),
                filename: "aged.png".into(),
            }],
            ..Default::default()
        },
        WireTurnMessage {
            role: "assistant".into(),
            content: "Created layout A".into(),
            provider_id: Some("claude".into()),
            model_id: Some("claude-sonnet-4-5".into()),
            provider_opaque_blocks: claude_opaque,
            tool_calls: claude_calls.clone(),
            ..Default::default()
        },
        WireTurnMessage {
            role: "tool".into(),
            content: "{\"screens\": []}".into(),
            tool_call_id: Some("toolu_01ABC".into()),
            tool_name: Some("cowok_screen_studio".into()),
            ..Default::default()
        },
        WireTurnMessage {
            role: "user".into(),
            content: "Turn 2: add dark card".into(),
            ..Default::default()
        },
        WireTurnMessage {
            role: "assistant".into(),
            content: "Added dark card".into(),
            provider_id: Some("gemini".into()),
            model_id: Some("gemini-2.5-pro".into()),
            provider_opaque_blocks: gem_opaque,
            ..Default::default()
        },
    ];

    let tool_def = WireToolDefinition {
        name: "cowok_screen_studio".into(),
        description: "Manage screens".into(),
        input_schema: json!({ "type": "object", "properties": {} }),
    };

    // Switch back to Provider A (Claude) with active multimodal window = 2 -> aged vision dehydrated + A opaque restored + B excluded
    let ctx_a = ByokWireContext {
        multi_turn_messages: wire_turns.clone(),
        tools: vec![tool_def.clone()],
        active_multimodal_window_turns: Some(2),
        ..Default::default()
    };
    let wire_a = build_provider_wire_payload_with_context(
        "claude",
        "claude-sonnet-4-5",
        "Turn 3: refine",
        CacheStrategy::AnthropicEphemeral,
        None,
        None,
        Some(&ctx_a),
    );
    let wire_a_str = wire_a.to_string();
    assert!(wire_a_str.contains("sig-claude-A-999"));
    assert!(!wire_a_str.contains("gem-sig-B-777"));
    assert!(!wire_a_str.contains("AGED_INLINE_BASE64_SHOULD_BE_STRIPPED"));
    assert!(wire_a_str.contains("cas://sha256/agedref01"));
    assert_eq!(wire_a["tools"][0]["name"], json!("cowok_screen_studio"));

    // OpenAI target normalizes `toolu_01ABC` -> `call_<27-base62>` identically on assistant tool_calls and tool message
    let oai_id = normalize_openai_tool_call_id("toolu_01ABC");
    assert!(oai_id.starts_with("call_") && oai_id.len() == 32);
    let wire_oai = build_provider_wire_payload_with_context(
        "openai",
        "gpt-5",
        "Turn 3: refine",
        CacheStrategy::None,
        None,
        None,
        Some(&ctx_a),
    );
    assert_eq!(
        wire_oai["messages"][1]["tool_calls"][0]["id"],
        json!(oai_id)
    );
    assert_eq!(wire_oai["messages"][2]["tool_call_id"], json!(oai_id));

    // Gemini 2.5 Pro target collapses unsigned foreign Claude tool_use into structured prose (0 HTTP 400)
    let wire_gem = build_provider_wire_payload_with_context(
        "gemini",
        "gemini-2.5-pro",
        "Turn 3: refine",
        CacheStrategy::None,
        None,
        None,
        Some(&ctx_a),
    );
    let gem_str = wire_gem.to_string();
    assert!(!gem_str.contains("\"functionCall\""));
    assert!(gem_str.contains("cowok_screen_studio"));

    // Direct dehydration helper sanity
    let mut direct = wire_turns;
    dehydrate_aged_vision_parts(&mut direct, 2);
    assert!(direct[0].inline_media.is_empty());
    assert_eq!(direct[0].cas_media_refs, vec!["cas://sha256/agedref01"]);
}

#[tokio::test]
async fn session_and_portal_isolation_for_patches_and_deterministic_node_uuids() {
    let ctx = setup_test_ctx();

    // 1. deterministic_node_uuid isolates tenant, project, session, portal, and screen
    let u_s1 = deterministic_node_uuid("t1", "p1", "sess-1", "billing", "overview");
    let u_s2 = deterministic_node_uuid("t1", "p1", "sess-2", "billing", "overview");
    let u_p2 = deterministic_node_uuid("t1", "p1", "sess-1", "admin", "overview");
    let u_t2 = deterministic_node_uuid("t2", "p1", "sess-1", "billing", "overview");
    assert_ne!(u_s1, u_s2);
    assert_ne!(u_s1, u_p2);
    assert_ne!(u_s1, u_t2);
    assert_eq!(
        u_s1,
        deterministic_node_uuid("t1", "p1", "sess-1", "billing", "overview")
    );

    // 2. Seed a legacy NULL-session patch row
    let legacy_html =
        "<html><body><main><h1 data-ff-id=\"hero\">Legacy Null</h1></main></body></html>";
    let legacy_sha = format!("{:x}", Sha256::digest(legacy_html.as_bytes()));
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO screen_artifact_patches (
                id, tenant_id, project_id, session_id, screen_id, ast_revision,
                base_artifact_sha, result_artifact_sha, ff_id, op_kind, apply_tier,
                reconciled_ff_ids, payload_json, html_snapshot, created_at
             ) VALUES (?1, ?2, ?3, NULL, 'billing::dash', 1, ?4, ?4, 'hero', 'TEXT_EDIT', 'INSTANT_UNDO', 0, '{}', ?5, 1000)",
            params![
                Uuid::new_v4().to_string(),
                ctx.tenant_id,
                ctx.project_id,
                legacy_sha,
                legacy_html
            ],
        )
        .expect("seed legacy null patch");
    }

    // 3. Session 1 patches via HTTP POST /api/v1/patch with sessionId="sess-1"
    let (st_p1, body_p1) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/patch",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "screenId": "dash",
            "portalKey": "billing",
            "sessionId": "sess-1",
            "baseArtifactSha256": legacy_sha,
            "expectedAstRevision": 1,
            "ffId": "hero",
            "opKind": "TEXT_EDIT",
            "payloadJson": { "text": "Session 1 View" }
        })),
    )
    .await;
    assert_eq!(st_p1, StatusCode::OK, "patch sess-1 failed: {body_p1}");

    // Session 2 sees legacy fallback (precedence over missing sess-2), NOT Session 1's edit!
    let (st_get_s2, body_get_s2) = send_json(
        &ctx.router,
        Method::GET,
        &format!(
            "/api/v1/patch?projectId={}&screenId=dash&portalKey=billing&sessionId=sess-2",
            ctx.project_id
        ),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(st_get_s2, StatusCode::OK);
    let html_s2 = body_get_s2["data"]["htmlSnapshot"].as_str().unwrap_or("");
    assert!(html_s2.contains("Legacy Null"), "sess-2 got: {html_s2}");
    assert!(!html_s2.contains("Session 1 View"));

    // Session 1 sees its own edit (session precedence over legacy NULL)
    let (st_get_s1, body_get_s1) = send_json(
        &ctx.router,
        Method::GET,
        &format!(
            "/api/v1/patch?projectId={}&screenId=dash&portalKey=billing&sessionId=sess-1",
            ctx.project_id
        ),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(st_get_s1, StatusCode::OK);
    let html_s1 = body_get_s1["data"]["htmlSnapshot"].as_str().unwrap_or("");
    assert!(html_s1.contains("Session 1 View"), "sess-1 got: {html_s1}");

    // Omitting sessionId must NOT leak sess-1's scoped edit; it only sees legacy NULL fallback
    let (st_get_omit, body_get_omit) = send_json(
        &ctx.router,
        Method::GET,
        &format!(
            "/api/v1/patch?projectId={}&screenId=dash&portalKey=billing",
            ctx.project_id
        ),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(st_get_omit, StatusCode::OK);
    let html_omit = body_get_omit["data"]["htmlSnapshot"].as_str().unwrap_or("");
    assert!(
        html_omit.contains("Legacy Null"),
        "omitted sessionId got: {html_omit}"
    );
    assert!(
        !html_omit.contains("Session 1 View"),
        "omitted sessionId leaked sess-1 edit!"
    );

    // Omitting sessionId with screenId=default fallback (patch history) must NOT leak sess-1's unscoped/default screen patch
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO screen_artifact_patches (
                id, tenant_id, project_id, session_id, screen_id, ast_revision,
                base_artifact_sha, result_artifact_sha, ff_id, op_kind, apply_tier,
                reconciled_ff_ids, payload_json, html_snapshot, created_at
             ) VALUES (?1, ?2, ?3, NULL, 'home-card', 1, ?4, ?4, 'hero', 'TEXT_EDIT', 'INSTANT_UNDO', 0, '{}', ?5, 1000)",
            params![Uuid::new_v4().to_string(), ctx.tenant_id, ctx.project_id, legacy_sha, legacy_html],
        )
        .expect("seed unscoped home-card baseline");
    }
    let (st_p_def_s1, body_p_def_s1) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/patch",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "screenId": "home-card",
            "sessionId": "sess-1",
            "baseArtifactSha256": legacy_sha,
            "expectedAstRevision": 1,
            "ffId": "hero",
            "opKind": "TEXT_EDIT",
            "payloadJson": { "text": "Sess1 Default Leak Check" }
        })),
    )
    .await;
    assert_eq!(
        st_p_def_s1,
        StatusCode::OK,
        "patch home-card failed: {body_p_def_s1}"
    );
    let (st_def_omit, body_def_omit) = send_json(
        &ctx.router,
        Method::GET,
        &format!(
            "/api/v1/patch?projectId={}&screenId=default",
            ctx.project_id
        ),
        &ctx.token,
        None,
    )
    .await;
    assert_eq!(st_def_omit, StatusCode::OK);
    let html_def_omit = body_def_omit["data"]["htmlSnapshot"].as_str().unwrap_or("");
    assert!(
        html_def_omit.contains("Legacy Null"),
        "default fallback got: {html_def_omit}"
    );
    assert!(
        !html_def_omit.contains("Sess1 Default Leak Check"),
        "screenId=default without sessionId leaked sess-1 edit: {html_def_omit}"
    );

    // 4. MCP backend isolation for cowok_screen_studio across sess-A & sess-B
    let backend_a = SqliteMcpWorkspaceBackend::new(
        Arc::clone(&ctx.state.registry),
        ctx.state.registry.pool().workspace_root(),
        &ctx.tenant_id,
        Some(ctx.project_id.clone()),
        "editor",
        false,
    )
    .with_session_id(Some("sess-mcp-a".to_string()));
    let backend_b = SqliteMcpWorkspaceBackend::new(
        Arc::clone(&ctx.state.registry),
        ctx.state.registry.pool().workspace_root(),
        &ctx.tenant_id,
        Some(ctx.project_id.clone()),
        "editor",
        false,
    )
    .with_session_id(Some("sess-mcp-b".to_string()));

    backend_a
        .call_tool(
            "cowok_screen_studio",
            &json!({
                "action": "upsert_screen",
                "project": ctx.project_id,
                "portalKey": "billing",
                "nodeId": "dash",
                "html": "<main><h1>MCP Session A Only</h1></main>"
            }),
            None,
        )
        .expect("mcp upsert sess-a");

    let (get_b_val, _, _) = backend_b
        .call_tool(
            "cowok_screen_studio",
            &json!({
                "action": "get",
                "project": ctx.project_id,
                "portalKey": "billing",
                "nodeId": "dash"
            }),
            None,
        )
        .expect("mcp get sess-b fallback");
    let mcp_b_html = get_b_val["html"].as_str().unwrap_or("");
    assert!(
        mcp_b_html.contains("Legacy Null"),
        "mcp b got: {mcp_b_html}"
    );
    assert!(!mcp_b_html.contains("MCP Session A Only"));

    let conn = ctx.state.registry.pool().connection().expect("conn");
    let (pages_a, _) = load_project_sketch_pages_for_portal_in_session(
        &conn,
        &ctx.tenant_id,
        &ctx.project_id,
        Some("billing"),
        Some("sess-mcp-a"),
    );
    assert!(pages_a
        .iter()
        .any(|p| p.html.contains("MCP Session A Only")));
}

#[tokio::test]
async fn three_way_spec_ssot_and_dynamic_portal_fallback_without_salesapp() {
    let ctx = setup_test_ctx();
    let now = Utc::now().timestamp_millis();
    let capsule_id = Uuid::new_v4().to_string();

    {
        let mut conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO deliverable_capsules (
                id, tenant_id, project_id, kind, slug, title, html_relpath, blueprint_relpath, artifact_manifest_relpath, created_at, updated_at
             ) VALUES (?1, ?2, ?3, 'website', 'marketing-home', 'Marketing Home', '.cowok-design/deliverables/website/marketing-home/marketing-home.html', '.cowok-design/deliverables/website/marketing-home/BLUEPRINT.md', '.cowok-design/deliverables/website/marketing-home/artifact.json', ?4, ?4)",
            params![capsule_id, ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed deliverable capsule");

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .expect("tx");
        let rev = reconcile_three_way_spec_ssot_in_tx(
            &tx,
            &ctx.tenant_id,
            &ctx.project_id,
            "03_UX_FLOW",
            "# Blueprint\n\n- [CONFIRMED] Hero -> Pricing -> Checkout\n",
            Some(&capsule_id),
            now,
        )
        .expect("reconcile 3-way ssot");
        assert_eq!(rev, 1);
        tx.commit().expect("commit 3-way");

        let h_sha: String = conn
            .query_row(
                "SELECT content_sha256 FROM hidden_spec_documents WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '03_UX_FLOW'",
                params![ctx.tenant_id, ctx.project_id],
                |r| r.get(0),
            )
            .expect("hidden_spec");
        let p_sha: String = conn
            .query_row(
                "SELECT content_sha256 FROM project_specs WHERE project_id = ?1 AND spec_key = '03_UX_FLOW.md'",
                params![ctx.project_id],
                |r| r.get(0),
            )
            .expect("project_specs");
        let d_sha: String = conn
            .query_row(
                "SELECT content_sha256 FROM deliverable_spec_documents WHERE tenant_id = ?1 AND capsule_id = ?2 AND spec_key = 'BLUEPRINT.md'",
                params![ctx.tenant_id, capsule_id],
                |r| r.get(0),
            )
            .expect("deliverable_spec_documents");
        assert_eq!(h_sha, p_sha);
        assert_eq!(p_sha, d_sha);
    }

    // POST /api/v1/sdi/clarify without portalId succeeds dynamically (zero hardcoded SalesApp)
    let (st_clarify, body_clarify) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/sdi/clarify",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "goalPrompt": "Build pricing landing page",
            "locale": "en"
        })),
    )
    .await;
    assert_eq!(st_clarify, StatusCode::OK, "clarify body: {body_clarify}");

    // POST /api/v1/cognitive/scan-components without portalId resolves from deliverable capsule -> MarketingWeb
    let (st_scan, body_scan) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/cognitive/scan-components",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "sketchHtmls": ["<main><header>Nav</header><section>Pricing</section></main>"]
        })),
    )
    .await;
    assert_eq!(st_scan, StatusCode::OK, "scan body: {body_scan}");
    assert_eq!(body_scan["data"]["portalId"], json!("MarketingWeb"));
}

#[tokio::test]
async fn confirmed_spec_overwrite_guard_blocks_over_50_percent_shrink_and_ambiguity_unless_forced()
{
    let ctx = setup_test_ctx();
    let long_confirmed_brand = "# 02 Brand Identity\n\n\
        - [CONFIRMED] **Brand Name:** Acme FinTech Cloud\n\
        - [CONFIRMED] **Theme Modes:** light, night\n\
        - [CONFIRMED] **Primary Color:** oklch(0.62 0.21 255)\n\
        - [CONFIRMED] **Typography:** Plus Jakarta Sans & JetBrains Mono\n\
        - [CONFIRMED] **Tone of Voice:** Crisp, authoritative, quantitative enterprise clarity.\n";

    let upload_uri = format!("/api/v1/projects/{}/inputs/upload", ctx.project_id);
    let (st1, _) = send_json(
        &ctx.router,
        Method::POST,
        &upload_uri,
        &ctx.token,
        Some(json!({
            "fileName": "02_BRAND_IDENTITY.md",
            "contentBase64": BASE64_STANDARD.encode(long_confirmed_brand.as_bytes()),
        })),
    )
    .await;
    assert_eq!(st1, StatusCode::CREATED);

    // >50% shrink without force -> 409 SPEC_OVERWRITE_GUARD
    let tiny_replacement = "# 02 Brand\n\nTiny";
    let (st_shrink, body_shrink) = send_json(
        &ctx.router,
        Method::POST,
        &upload_uri,
        &ctx.token,
        Some(json!({
            "fileName": "02_BRAND_IDENTITY.md",
            "contentBase64": BASE64_STANDARD.encode(tiny_replacement.as_bytes()),
        })),
    )
    .await;
    assert_eq!(
        st_shrink,
        StatusCode::CONFLICT,
        "shrink resp: {body_shrink}"
    );
    assert_eq!(body_shrink["error"]["code"], json!("SPEC_OVERWRITE_GUARD"));

    let brand_spec_path = spec_registry::sync::resolve_jailed_spec_path(
        ctx._tmp.path(),
        domain::CanonicalSpecKey::BRAND_IDENTITY,
    )
    .expect("resolve jailed brand path");
    let on_disk_brand = std::fs::read_to_string(&brand_spec_path)
        .expect("02_BRAND_IDENTITY.md must still exist after 409 shrink guard");
    assert!(
        on_disk_brand.contains("Acme FinTech Cloud") && !on_disk_brand.contains("Tiny"),
        "409 overwrite guard must leave on-disk asset untouched, got: {on_disk_brand}"
    );

    // Ambiguous replacement without force -> 409 SPEC_OVERWRITE_GUARD
    let ambiguous_replacement = "# 02 Brand Identity\n\n\
        - [AMBIGUOUS] **Brand Name:** Maybe NewBrand or Acme FinTech Cloud\n\
        - [MISSING] **Theme Modes:** TBD\n\
        - [CONFIRMED] **Primary Color:** oklch(0.55 0.18 220)\n\
        - [CONFIRMED] **Typography:** Inter & Fira Code across surfaces and tables.\n";
    let (st_amb, body_amb) = send_json(
        &ctx.router,
        Method::POST,
        &upload_uri,
        &ctx.token,
        Some(json!({
            "fileName": "02_BRAND_IDENTITY.md",
            "contentBase64": BASE64_STANDARD.encode(ambiguous_replacement.as_bytes()),
        })),
    )
    .await;
    assert_eq!(st_amb, StatusCode::CONFLICT, "ambiguity resp: {body_amb}");
    assert_eq!(body_amb["error"]["code"], json!("SPEC_OVERWRITE_GUARD"));

    // With force=true -> succeeds (201)
    let (st_force, _) = send_json(
        &ctx.router,
        Method::POST,
        &upload_uri,
        &ctx.token,
        Some(json!({
            "fileName": "02_BRAND_IDENTITY.md",
            "contentBase64": BASE64_STANDARD.encode(tiny_replacement.as_bytes()),
            "force": true,
        })),
    )
    .await;
    assert_eq!(st_force, StatusCode::CREATED);
}

#[tokio::test]
async fn mcp_write_preserves_explicit_session_id_and_reconcile_skips_ambiguous_capsule() {
    let ctx = setup_test_ctx();
    let now = Utc::now().timestamp_millis();

    {
        let mut conn = ctx.state.registry.pool().connection().expect("conn");
        // F-01 setup: 1 legacy unowned flow_graph (session_id='') and 1 chat_session
        conn.execute(
            "INSERT INTO flow_graphs (id, tenant_id, project_id, session_id, portal_key, title, version, layout_version, revision, updated_at)
             VALUES (?1, ?2, ?3, '', 'default', 'Legacy Default', 1, 1, 1, ?4)",
            params![Uuid::new_v4().to_string(), ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed legacy flow_graph");
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, created_at, updated_at)
             VALUES ('sess-explicit-a', ?1, ?2, 'Explicit A', ?3, ?3)",
            params![ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed 1 chat_session");

        let backend = SqliteMcpWorkspaceBackend::new(
            ctx.state.registry.clone(),
            ctx.state
                .registry
                .pool()
                .connection()
                .ok()
                .map(|_| std::path::PathBuf::from("."))
                .unwrap_or_default(),
            &ctx.tenant_id,
            Some(ctx.project_id.clone()),
            "editor",
            true,
        )
        .with_session_id(Some("sess-explicit-a".to_string()));

        backend
            .call_tool(
                "cowok_userflow_graph",
                &json!({
                    "action": "upsert",
                    "portalKey": "studio-workspace",
                    "nodes": [{ "screenKey": "home", "title": "Explicit Home", "routePath": "/home" }]
                }),
                None,
            )
            .expect("upsert explicit session graph");

        let written_sid: String = conn
            .query_row(
                "SELECT session_id FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND portal_key = 'studio-workspace'",
                params![ctx.tenant_id, ctx.project_id],
                |r| r.get(0),
            )
            .expect("query written studio-workspace graph");
        assert_eq!(written_sid, "sess-explicit-a");

        // F-02 setup: 2 deliverable_capsules; reconciling without capsule_id_opt must NOT overwrite either
        let cap1 = Uuid::new_v4().to_string();
        let cap2 = Uuid::new_v4().to_string();
        for (cid, slug) in [(&cap1, "web-a"), (&cap2, "web-b")] {
            conn.execute(
                "INSERT INTO deliverable_capsules (
                    id, tenant_id, project_id, kind, slug, title, html_relpath, blueprint_relpath, artifact_manifest_relpath, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, 'website', ?4, ?4, ?5, ?6, ?7, ?8, ?8)",
                params![
                    cid,
                    ctx.tenant_id,
                    ctx.project_id,
                    slug,
                    format!(".cowok-design/deliverables/website/{slug}/{slug}.html"),
                    format!(".cowok-design/deliverables/website/{slug}/BLUEPRINT.md"),
                    format!(".cowok-design/deliverables/website/{slug}/artifact.json"),
                    now
                ],
            )
            .expect("seed deliverable capsule");
        }
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .expect("tx");
        reconcile_three_way_spec_ssot_in_tx(
            &tx,
            &ctx.tenant_id,
            &ctx.project_id,
            "03_UX_FLOW",
            "# Updated Project Global Flow",
            None,
            now,
        )
        .expect("reconcile without capsule_id");
        tx.commit().expect("commit");

        let count_cap_docs: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM deliverable_spec_documents WHERE tenant_id = ?1 AND project_id = ?2",
                params![ctx.tenant_id, ctx.project_id],
                |r| r.get(0),
            )
            .expect("count deliverable_spec_documents");
        assert_eq!(
            count_cap_docs, 0,
            "must not guess a capsule when 2 capsules exist"
        );
    }
}

#[tokio::test]
async fn persist_and_replay_multiturn_wire_tools_and_deferred_tool_definitions() {
    let ctx = setup_test_ctx();
    let sid = "sess-wire-replay";
    let now = Utc::now().timestamp_millis();
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, active_branch_epoch, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Wire Replay', 1, ?4, ?4)",
            params![sid, ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed chat session");
    }

    let extra_turns = vec![
        WireTurnMessage {
            role: "user".to_string(),
            content: "Redundant wrapped prompt".to_string(),
            ..Default::default()
        },
        WireTurnMessage {
            role: "assistant".to_string(),
            content: String::new(),
            provider_id: Some("claude".to_string()),
            model_id: Some("claude-sonnet-4-6".to_string()),
            provider_opaque_blocks: vec![json!({
                "type": "thinking",
                "thinking": "Check graph first",
                "signature": "sig-multiturn-01"
            })],
            tool_calls: vec![
                WireToolCall {
                    id: "call_1".to_string(),
                    name: "cowok_userflow_graph".to_string(),
                    arguments: json!({"action": "get"}),
                    thought_signature: None,
                },
                WireToolCall {
                    id: "call_2".to_string(),
                    name: "de-phase-router".to_string(),
                    arguments: json!({"phase": "design"}),
                    thought_signature: Some("gem-thought-01".to_string()),
                },
            ],
            ..Default::default()
        },
        WireTurnMessage {
            role: "tool".to_string(),
            content: "{\"nodes\":[]}".to_string(),
            tool_call_id: Some("call_1".to_string()),
            tool_name: Some("cowok_userflow_graph".to_string()),
            ..Default::default()
        },
        WireTurnMessage {
            role: "tool".to_string(),
            content: "{\"stage\":2}".to_string(),
            tool_call_id: Some("call_2".to_string()),
            tool_name: Some("de-phase-router".to_string()),
            ..Default::default()
        },
    ];

    persist_session_turns_and_messages(
        &ctx.state,
        &ctx.tenant_id,
        &ctx.project_id,
        sid,
        "exec-wire-replay",
        Some("claude"),
        Some("claude-sonnet-4-6"),
        "Build multi-portal flow",
        "All portals synced.",
        &[],
        &[json!({"type": "text", "text": "Final answer"})],
        &extra_turns,
        120,
        45,
        80,
        20,
        "provider_actual",
    );

    let replayed =
        load_byok_wire_history_turns(&ctx.state, &ctx.tenant_id, &ctx.project_id, sid, &[]);
    assert_eq!(
        replayed.len(),
        5,
        "expected user + assistant(tools) + 2*tool + assistant(final): {replayed:?}"
    );
    assert_eq!(replayed[0].role, "user");
    assert_eq!(replayed[0].content, "Build multi-portal flow");
    assert_eq!(replayed[1].role, "assistant");
    assert_eq!(replayed[1].tool_calls.len(), 2);
    assert_eq!(replayed[1].tool_calls[1].name, "de-phase-router");
    assert_eq!(
        replayed[1].provider_opaque_blocks[0]["signature"],
        json!("sig-multiturn-01")
    );
    assert_eq!(replayed[2].role, "tool");
    assert_eq!(replayed[2].tool_call_id.as_deref(), Some("call_1"));
    assert_eq!(
        replayed[2].tool_name.as_deref(),
        Some("cowok_userflow_graph")
    );
    assert_eq!(replayed[3].role, "tool");
    assert_eq!(replayed[3].tool_call_id.as_deref(), Some("call_2"));
    assert_eq!(replayed[3].tool_name.as_deref(), Some("de-phase-router"));
    assert_eq!(replayed[4].role, "assistant");
    assert_eq!(replayed[4].content, "All portals synced.");

    let active_tools = build_active_wire_tool_definitions(&ctx.state, &ctx.tenant_id);
    for expected in [
        "de-phase-router",
        "de-catalog-lookup",
        "qc-live-motion",
        "qc-fx-runtime-parity",
    ] {
        let tool = active_tools
            .iter()
            .find(|t| t.name == expected)
            .unwrap_or_else(|| panic!("missing canonical deferred tool '{expected}' in active WireToolDefinition list"));
        let props = tool.input_schema["properties"]
            .as_object()
            .expect("tool input_schema.properties must be an object");
        assert!(
            !props.is_empty(),
            "tool '{expected}' must declare non-empty parameter schema properties, got: {}",
            tool.input_schema
        );
    }
    let lookup = active_tools
        .iter()
        .find(|t| t.name == "de-catalog-lookup")
        .expect("lookup");
    assert!(lookup.input_schema["properties"].get("query").is_some());
    let motion = active_tools
        .iter()
        .find(|t| t.name == "qc-live-motion")
        .expect("motion");
    assert!(motion.input_schema["properties"].get("html").is_some());
}

#[tokio::test]
async fn put_hidden_spec_and_reconcile_reject_cross_tenant_capsule_id() {
    let ctx = setup_test_ctx();
    let now = Utc::now().timestamp_millis();
    let cap_a = Uuid::new_v4().to_string();
    let project_b = Uuid::new_v4().to_string();
    let tenant_b = "tenant-b-idor".to_string();
    let token_b = format!("sess-b-{}", Uuid::new_v4());
    {
        let conn = ctx.state.registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO deliverable_capsules (
                id, tenant_id, project_id, kind, slug, title, html_relpath, blueprint_relpath, artifact_manifest_relpath, created_at, updated_at
             ) VALUES (?1, ?2, ?3, 'website', 'web-a', 'Web A', '.cowok-design/deliverables/website/web-a/web-a.html', '.cowok-design/deliverables/website/web-a/BLUEPRINT.md', '.cowok-design/deliverables/website/web-a/artifact.json', ?4, ?4)",
            params![cap_a, ctx.tenant_id, ctx.project_id, now],
        )
        .expect("seed tenant A capsule");

        let root_b = ctx._tmp.path().join("tenant-b");
        std::fs::create_dir_all(&root_b).expect("mkdir b");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Tenant B Studio', ?4, 'Tenant B brief', 'ACTIVE', ?5, ?5)",
            params![project_b, tenant_b, format!("proj-b-{}", &project_b[..8]), root_b.display().to_string(), now],
        )
        .expect("seed tenant B project");
    }
    ctx.state.auth.insert_session(
        token_b.clone(),
        FlowPrincipal {
            tenant_id: tenant_b.clone(),
            user_id: "user-b".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );

    let (st_http, body_http) = send_json(
        &ctx.router,
        Method::PUT,
        "/api/v1/cognitive/hidden-specs",
        &token_b,
        Some(json!({
            "projectId": project_b,
            "specKey": "03_UX_FLOW",
            "expectedRevision": 0,
            "contentMarkdown": "# Forged Cross-Tenant Spec",
            "capsuleId": cap_a
        })),
    )
    .await;
    assert_eq!(
        st_http,
        StatusCode::NOT_FOUND,
        "cross-tenant capsuleId must be rejected: {body_http}"
    );
    assert_eq!(body_http["error"]["code"], json!("CAPSULE_NOT_FOUND"));

    let mut conn = ctx.state.registry.pool().connection().expect("conn");
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .expect("tx");
    let err = reconcile_three_way_spec_ssot_in_tx(
        &tx,
        &tenant_b,
        &project_b,
        "03_UX_FLOW",
        "# Direct Cross-Tenant Forgery",
        Some(&cap_a),
        now,
    )
    .expect_err("reconcile_three_way_spec_ssot_in_tx must fail closed on foreign capsule_id");
    drop(err);
    tx.rollback().expect("rollback");

    let cross_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM deliverable_spec_documents WHERE capsule_id = ?1 AND tenant_id = ?2",
            params![cap_a, tenant_b],
            |r| r.get(0),
        )
        .expect("count deliverable_spec_documents");
    assert_eq!(cross_rows, 0);
}

#[tokio::test]
async fn orchestrator_live_patch_isolates_screen_bridge_and_base_sha_across_sessions() {
    let ctx = setup_test_ctx();

    let patch_a = serde_json::json!({
        "screenId": "shared-orch-screen",
        "ffId": "hero-title",
        "opKind": "TEXT_EDIT",
        "payload": { "text": "Session A Confidential Copy" }
    })
    .to_string();
    let (st_a, body_a) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/orchestrator/live-patch",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "sessionId": "sess-orch-a",
            "screenId": "shared-orch-screen",
            "action": "apply",
            "liveSpecPayload": patch_a
        })),
    )
    .await;
    assert_eq!(st_a, StatusCode::OK, "orch A failed: {body_a}");

    let patch_b = serde_json::json!({
        "screenId": "shared-orch-screen",
        "ffId": "hero-title",
        "opKind": "TEXT_EDIT",
        "payload": { "text": "Session B Fresh Copy" }
    })
    .to_string();
    let (st_b, body_b) = send_json(
        &ctx.router,
        Method::POST,
        "/api/v1/orchestrator/live-patch",
        &ctx.token,
        Some(json!({
            "projectId": ctx.project_id,
            "sessionId": "sess-orch-b",
            "screenId": "shared-orch-screen",
            "action": "apply",
            "liveSpecPayload": patch_b
        })),
    )
    .await;
    assert_eq!(st_b, StatusCode::OK, "orch B failed: {body_b}");

    let conn = ctx.state.registry.pool().connection().expect("conn");
    let (base_a, res_a, html_a): (String, String, String) = conn
        .query_row(
            "SELECT base_artifact_sha, result_artifact_sha, html_snapshot
             FROM screen_artifact_patches
             WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = 'sess-orch-a' AND screen_id = 'shared-orch-screen'
             ORDER BY ast_revision DESC LIMIT 1",
            params![ctx.tenant_id, ctx.project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("row A");
    let (base_b, _res_b, html_b): (String, String, String) = conn
        .query_row(
            "SELECT base_artifact_sha, result_artifact_sha, html_snapshot
             FROM screen_artifact_patches
             WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = 'sess-orch-b' AND screen_id = 'shared-orch-screen'
             ORDER BY ast_revision DESC LIMIT 1",
            params![ctx.tenant_id, ctx.project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("row B");
    assert!(
        html_a.contains("Session A Confidential Copy"),
        "A html: {html_a}"
    );
    assert!(html_b.contains("Session B Fresh Copy"), "B html: {html_b}");
    assert!(
        !html_b.contains("Session A Confidential Copy"),
        "bridge state leaked A->B: {html_b}"
    );
    assert_ne!(
        base_b, res_a,
        "Session B must not chain base_artifact_sha off Session A result"
    );
    let _ = base_a;
}
