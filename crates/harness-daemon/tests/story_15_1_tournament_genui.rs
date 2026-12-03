// @story 15.1
// @implements AC-01, AC-02, AC-04, AC-05 (POST /api/v1/tournament/start GenUI Directives, build_axis_llm_prompt, GET /api/v1/skills/catalog OptionalPeer JIT Metadata & tier1IndexSha256 Invariance)

use std::fs;
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use bot_fleet::design_tournament::{DesignAxis, GenuiInteractivityLevel, TournamentGenuiConfig};
use chrono::Utc;
use harness_daemon::daemon_auth::{DaemonAuthState, FlowPrincipal};
use harness_daemon::routes::design_tournament::{
    build_axis_llm_prompt, sanitize_llm_tournament_html,
};
use harness_daemon::routes::skills_catalog::invalidate_catalog_cache_for_tenant;
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use plugin_host::sanitize_genui_diagram_html;
use rusqlite::params;
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;

struct Story151Harness {
    _dir: tempfile::TempDir,
    app: Router,
    project_id: String,
    editor_tok: String,
}

fn setup_harness() -> Story151Harness {
    std::env::set_var("COWOK_TOURNAMENT_ALLOW_BYOS", "0");
    let dir = tempdir().expect("tempdir");
    fs::create_dir_all(dir.path().join("skills/design-craft")).expect("mkdir skills");

    let db_path = dir.path().join(".cowok-design").join("daemon-151.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_id = uuid::Uuid::new_v4().to_string();

    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-151', 'proj-151', 'Story 15.1 GenUI Proj', ?2, '', 'ACTIVE', 1000, 1000)",
            params![project_id, dir.path().to_string_lossy().as_ref()],
        )
        .expect("seed project");
    }

    let auth =
        DaemonAuthState::from_registry_root_with_pool(dir.path(), Some(registry.pool().clone()));
    let expires_at = Utc::now().timestamp() + 3600;
    let editor_tok = format!("cwk_sess_151_{}", uuid::Uuid::new_v4().simple());
    auth.insert_session(
        editor_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-151".to_string(),
            user_id: "designer-151".to_string(),
            role: "editor".to_string(),
        },
        expires_at,
    );

    let state =
        DaemonAppState::with_auth(Arc::clone(&registry), "127.0.0.1".to_string(), 4173, auth);
    let _ = harness_daemon::routes::orchestrator::shared_write_actor_for_pool(registry.pool());
    invalidate_catalog_cache_for_tenant("tenant-151");
    let app = build_router(state);

    Story151Harness {
        _dir: dir,
        app,
        project_id,
        editor_tok,
    }
}

async fn send_json(
    app: &Router,
    method: Method,
    uri: &str,
    session_token: &str,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4173")
        .header("x-cowok-session-token", session_token);
    let body = if let Some(val) = payload {
        builder = builder.header("content-type", "application/json");
        Body::from(val.to_string())
    } else {
        Body::empty()
    };
    let req = builder.body(body).expect("build request");
    let resp = app.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .expect("collect")
        .to_bytes();
    let json_val: Value = serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({}));
    (status, json_val)
}

#[test]
fn build_axis_llm_prompt_emits_4_axis_creativity_spectrum_and_custom_genui_directive() {
    let cfg = TournamentGenuiConfig {
        genui_level_target: Some(GenuiInteractivityLevel::Level3AdaptiveWorkbench),
        include_diagram_pack: true,
        axis_genui_directive: Some(
            "Show clickable Userflow DAG nodes instead of prose".to_string(),
        ),
    };

    for axis in DesignAxis::ALL {
        let prompt = build_axis_llm_prompt(
            "Design AI studio architecture showcase",
            axis,
            "[Optional JIT Pack: diagram-infographic]",
            Some(&cfg),
        );
        assert!(prompt.contains(axis.as_str()));
        assert!(prompt.contains("Level 3 (Kinetic / Adaptive GenUI Workbench)"));
        assert!(prompt.contains("Show clickable Userflow DAG nodes instead of prose"));
        assert!(prompt.contains("diagram-infographic"));
        assert!(prompt.contains("@media print"));
        assert!(prompt.contains("390px"));
    }
}

#[tokio::test]
async fn tournament_start_supports_genui_directives_and_diagram_pack_while_preserving_story_10_3_compat(
) {
    let h = setup_harness();

    // 1. Backward-compatible Story 10.3 request (no GenUI extension fields)
    let (compat_status, compat_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Executive operations dashboard"
        })),
    )
    .await;
    assert_eq!(compat_status, StatusCode::OK, "body={compat_body}");
    assert_eq!(compat_body["data"]["variants"].as_array().unwrap().len(), 4);
    assert_eq!(compat_body["data"]["includeDiagramPack"], false);

    // 2. Story 15.1 GenUI + Diagram Pack request
    let (genui_status, genui_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Interactive architecture topology showcase with live DAG",
            "genuiLevelTarget": "level_3_adaptive_workbench",
            "includeDiagramPack": true,
            "axisGenuiDirective": "Render clickable inline SVG flow proof and @media print tabs"
        })),
    )
    .await;
    assert_eq!(genui_status, StatusCode::OK, "body={genui_body}");
    assert_eq!(
        genui_body["data"]["genuiLevelTarget"],
        "level_3_adaptive_workbench"
    );
    assert_eq!(genui_body["data"]["includeDiagramPack"], true);
    assert_eq!(
        genui_body["data"]["axisGenuiDirective"],
        "Render clickable inline SVG flow proof and @media print tabs"
    );

    let variants = genui_body["data"]["variants"].as_array().unwrap();
    assert_eq!(variants.len(), 4);
    for v in variants {
        let html = v["html"].as_str().expect("variant html");
        let (sanitized, _) = sanitize_genui_diagram_html(html)
            .expect("GenUI diagram tournament variant must pass static SVG/390px/print sanitizer");
        assert!(sanitized.contains("<svg"));
        assert!(sanitized.to_ascii_lowercase().contains("viewbox="));
        assert!(sanitized.contains("@media print"));
    }

    // 3. Reject overly long axisGenuiDirective (> 480 chars)
    let too_long = "x".repeat(481);
    let (bad_status, bad_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Test directive validation",
            "axisGenuiDirective": too_long
        })),
    )
    .await;
    assert_eq!(bad_status, StatusCode::BAD_REQUEST, "body={bad_body}");
    assert_eq!(bad_body["error"]["code"], "VALIDATION_ERROR");
}

#[tokio::test]
async fn skills_catalog_exposes_optional_peers_jit_activation_without_mutating_tier1_prefix_hash() {
    let h = setup_harness();

    // 1. Baseline catalog (no query)
    let (st_base, body_base) = send_json(
        &h.app,
        Method::GET,
        &format!("/api/v1/skills/catalog?projectId={}", h.project_id),
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(st_base, StatusCode::OK, "body={body_base}");
    let base_tier1_sha = body_base["data"]["tier1IndexSha256"]
        .as_str()
        .expect("tier1IndexSha256");
    let peers_base = body_base["data"]["optionalPeers"]
        .as_array()
        .expect("optionalPeers exposed on GET /api/v1/skills/catalog");
    let diag_base = peers_base
        .iter()
        .find(|p| p["packId"] == "diagram-infographic")
        .expect("diagram-infographic must appear in optionalPeers");
    assert_eq!(diag_base["kind"], "local-jit-pack");
    assert_eq!(diag_base["active"], false);
    assert_eq!(diag_base["jitInjected"], false);

    // 2. CRUD SaaS query -> negative-keyword guard keeps diagram-infographic inactive & tier1IndexSha256 byte-identical
    let (st_crud, body_crud) = send_json(
        &h.app,
        Method::GET,
        &format!(
            "/api/v1/skills/catalog?projectId={}&q=CRUD+admin+table+login+form",
            h.project_id
        ),
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(st_crud, StatusCode::OK, "body={body_crud}");
    assert_eq!(
        body_crud["data"]["tier1IndexSha256"].as_str(),
        Some(base_tier1_sha)
    );
    let diag_crud = body_crud["data"]["optionalPeers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["packId"] == "diagram-infographic")
        .unwrap();
    assert_eq!(diag_crud["active"], false);
    assert_eq!(diag_crud["jitInjected"], false);

    // 3. Diagram/Topology query -> activates diagram-infographic JIT in Zone 2, tier1IndexSha256 still byte-identical!
    let (st_diag, body_diag) = send_json(
        &h.app,
        Method::GET,
        &format!(
            "/api/v1/skills/catalog?projectId={}&q=architecture+diagram+topology",
            h.project_id
        ),
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(st_diag, StatusCode::OK, "body={body_diag}");
    assert_eq!(
        body_diag["data"]["tier1IndexSha256"].as_str(),
        Some(base_tier1_sha)
    );
    let diag_active = body_diag["data"]["optionalPeers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["packId"] == "diagram-infographic")
        .unwrap();
    assert_eq!(diag_active["active"], true);
    assert_eq!(diag_active["jitInjected"], true);

    // 4. Reject overly long q (> 4096 chars) with 400 VALIDATION_ERROR
    let long_q = "a".repeat(4097);
    let (st_long, body_long) = send_json(
        &h.app,
        Method::GET,
        &format!(
            "/api/v1/skills/catalog?projectId={}&q={long_q}",
            h.project_id
        ),
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(st_long, StatusCode::BAD_REQUEST, "body={body_long}");
    assert_eq!(body_long["error"]["code"], "VALIDATION_ERROR");
}

#[tokio::test]
async fn tournament_enforces_genui_guard_on_overrides_select_crystallize_and_preserves_native_html5(
) {
    // 1. strip_markdown_code_fences does not truncate inline ``` inside HTML, and normalize_untrusted_llm_html
    //    preserves native <figure>/<details>/<summary>/<dialog>/<dl> while stripping remote http(s) src/href.
    let html_with_inline_ticks_and_native_tags = r#"<!DOCTYPE html><html><head><style>.box{display:grid}</style></head><body>
      <main data-ff-id="ff-main">
        <figure data-ff-id="ff-fig"><figcaption>Snippet <code>```const x = 1;```</code></figcaption></figure>
        <details open data-ff-id="ff-det"><summary>Details</summary><dl><dt>Key</dt><dd>Val</dd></dl></details>
        <img src="https&#58;//evil.example.com/track.png" alt="blocked" />
        <a href="https://evil.example.com/phish">External</a>
      </main>
    </body></html>"#;
    let clean = sanitize_llm_tournament_html(html_with_inline_ticks_and_native_tags)
        .expect("inline code fence and native HTML5 tags must sanitize cleanly");
    assert!(clean.contains("<figure"), "clean={clean}");
    assert!(clean.contains("<figcaption"), "clean={clean}");
    assert!(clean.contains("<details"), "clean={clean}");
    assert!(clean.contains("<summary"), "clean={clean}");
    assert!(clean.contains("<dl"), "clean={clean}");
    assert!(!clean.contains("evil.example.com"), "clean={clean}");

    let h = setup_harness();

    // 2. branchOverrides with includeDiagramPack=true that fails GenUI/print/SVG guard MUST be rejected (422)
    let (bad_ov_status, bad_ov_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Diagram architecture map",
            "includeDiagramPack": true,
            "branchOverrides": [{
                "axis": "INFORMATION_DENSITY",
                "initialHtml": "<!DOCTYPE html><html><body><main data-ff-id=\"ff-a\"><p>Missing SVG and print CSS</p></main></body></html>"
            }]
        })),
    )
    .await;
    assert_eq!(
        bad_ov_status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "body={bad_ov_body}"
    );
    assert_eq!(bad_ov_body["error"]["code"], "GENUI_VALIDATION_ERROR");

    // 3. Valid GenUI tournament start -> select -> crystallize succeeds, while invalid SVG crystallize fails (422)
    let (ok_status, ok_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Interactive architecture diagram topology",
            "includeDiagramPack": true
        })),
    )
    .await;
    assert_eq!(ok_status, StatusCode::OK, "body={ok_body}");
    let run_id = ok_body["data"]["runId"].as_str().unwrap();
    let winner_id = ok_body["data"]["variants"][0]["id"].as_str().unwrap();

    let (sel_status, sel_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/select",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "runId": run_id,
            "winningVariantId": winner_id,
            "generationEpoch": 2
        })),
    )
    .await;
    assert_eq!(sel_status, StatusCode::OK, "body={sel_body}");

    let (cryst_ok_status, cryst_ok_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/crystallize",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "runId": run_id,
            "variantId": winner_id,
            "packageKind": "STARTER_TEMPLATE",
            "name": "GenUI Diagram Starter"
        })),
    )
    .await;
    assert_eq!(cryst_ok_status, StatusCode::OK, "body={cryst_ok_body}");

    let (cryst_bad_status, cryst_bad_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/crystallize",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "packageKind": "STARTER_TEMPLATE",
            "name": "Bad SVG Snapshot",
            "htmlSnapshot": "<!DOCTYPE html><html><body><svg viewBox=\"0 0 200 80\"><text x=\"10\" y=\"20\" font-size=\"8\">Tiny</text></svg></body></html>"
        })),
    )
    .await;
    assert_eq!(
        cryst_bad_status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "body={cryst_bad_body}"
    );
    assert_eq!(cryst_bad_body["error"]["code"], "GENUI_VALIDATION_ERROR");
}

#[tokio::test]
async fn dogfood_v8_query_alias_fast_fail_axes_verify_key_persist_and_live_web_export() {
    let h = setup_harness();

    // 1. GET /api/v1/skills/catalog?query=... alias activates motion-hyperframes JIT pack
    let (cat_st, cat_body) = send_json(
        &h.app,
        Method::GET,
        &format!(
            "/api/v1/skills/catalog?projectId={}&query=landing+page+motion+choreography",
            h.project_id
        ),
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(cat_st, StatusCode::OK, "cat_body={cat_body}");
    let peers = cat_body["data"]["optionalPeers"]
        .as_array()
        .expect("optionalPeers");
    let motion = peers
        .iter()
        .find(|p| p["packId"] == "motion-hyperframes")
        .expect("motion-hyperframes peer");
    assert_eq!(
        motion["jitInjected"], true,
        "query alias must activate motion-hyperframes: {motion}"
    );

    // 2. POST /api/v1/tournament/start with 1 axis fails fast (< 500ms) with 400 VALIDATION_ERROR
    let t0 = std::time::Instant::now();
    let (bad_ax_st, bad_ax_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/tournament/start",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "prompt": "Cowok.ai Landing Page",
            "axes": ["INFORMATION_DENSITY"]
        })),
    )
    .await;
    assert_eq!(bad_ax_st, StatusCode::BAD_REQUEST, "body={bad_ax_body}");
    assert!(
        t0.elapsed().as_millis() < 500,
        "1-axis validation took {:?}",
        t0.elapsed()
    );

    // 3. POST /api/v1/doctor/verify-key with persistInVault=true persists gemini_decision_1
    let (vk_st, vk_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/doctor/verify-key",
        &h.editor_tok,
        Some(json!({
            "providerId": "gemini_decision_1",
            "apiKey": format!("{}{}", "AIzaSy", "DogfoodV8TestKey1234567890"),
            "dryRunFormatOnly": true,
            "persistInVault": true
        })),
    )
    .await;
    assert_eq!(vk_st, StatusCode::OK, "vk_body={vk_body}");
    assert_eq!(vk_body["valid"], true);

    let (vk_list_st, vk_list_body) = send_json(
        &h.app,
        Method::GET,
        "/api/v1/vault/keys",
        &h.editor_tok,
        None,
    )
    .await;
    assert_eq!(vk_list_st, StatusCode::OK, "vk_list_body={vk_list_body}");
    let keys_arr = vk_list_body.as_array().expect("vault keys array");
    assert!(
        keys_arr
            .iter()
            .any(|k| k["providerId"] == "gemini_decision_1" && k["status"] == "configured"),
        "verify-key with persistInVault=true must persist gemini_decision_1 into vault: {vk_list_body}"
    );

    // 4. POST /api/v1/export/html-bundle blocks UNSCANNED without override, and with layoutMode=LIVE_WEB + overrideQcWarning disables Stageshow 16:9 wrapper
    let (exp_block_st, exp_block_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/export/html-bundle",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "title": "Cowok.ai Live Web",
            "layoutMode": "LIVE_WEB",
            "html": "<!DOCTYPE html><html><body><header>Nav</header><main><section><h1>Cowok.ai</h1></section></main></body></html>"
        })),
    )
    .await;
    assert_eq!(
        exp_block_st,
        StatusCode::CONFLICT,
        "UNSCANNED html-bundle must block: {exp_block_body}"
    );
    assert_eq!(exp_block_body["error"], "QC_GATE_UNSCANNED_BLOCKED");

    let (exp_st, exp_body) = send_json(
        &h.app,
        Method::POST,
        "/api/v1/export/html-bundle",
        &h.editor_tok,
        Some(json!({
            "projectId": h.project_id,
            "title": "Cowok.ai Live Web",
            "layoutMode": "LIVE_WEB",
            "overrideQcWarning": true,
            "html": "<!DOCTYPE html><html><body><header>Nav</header><main><section><h1>Cowok.ai</h1></section></main></body></html>"
        })),
    )
    .await;
    assert_eq!(exp_st, StatusCode::OK, "exp_body={exp_body}");
    assert_eq!(exp_body["data"]["presenterEnabled"], false);
    assert!(
        !exp_body["data"]["htmlContent"]
            .as_str()
            .unwrap()
            .contains("data-stageshow-active"),
        "LIVE_WEB export must not inject Stageshow 16:9 wrapper"
    );

    // 5. POST /api/v1/projects/:id/skills/prompt-bundles resolves `design-craft` + optional JIT packs
    let (pb_st, pb_body) = send_json(
        &h.app,
        Method::POST,
        &format!("/api/v1/projects/{}/skills/prompt-bundles", h.project_id),
        &h.editor_tok,
        Some(json!({
            "runId": "dogfood-v8-upgrade-pb",
            "selectedSkillNames": ["design-craft", "impeccable-polish", "motion-hyperframes", "diagram-infographic"],
            "maxLearnTokens": 1200
        })),
    )
    .await;
    assert_eq!(pb_st, StatusCode::OK, "pb_body={pb_body}");
    let pb_xml = pb_body["fencedPromptXml"].as_str().unwrap_or("");
    assert!(
        pb_xml.contains("design-craft"),
        "design-craft alias missing in prompt bundle: {pb_xml}"
    );
    assert!(
        pb_xml.contains("motion-hyperframes"),
        "motion-hyperframes missing: {pb_xml}"
    );
    assert!(
        pb_xml.contains("diagram-infographic"),
        "diagram-infographic missing: {pb_xml}"
    );

    // 6. Surgical inline style sanitizer keeps safe layout declarations while dropping blocked CSS tokens
    let mixed_inline_html = r#"<!DOCTYPE html><html><body><main data-ff-id="m1"><div style="display:block;margin-bottom:8px;background:url(https://evil.example/a.png)" data-ff-id="k1">KPI</div></main></body></html>"#;
    let surgical_clean = sanitize_llm_tournament_html(mixed_inline_html)
        .expect("surgical inline style filter must keep safe layout CSS and drop blocked url()");
    let surgical_compact: String = surgical_clean
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    assert!(
        surgical_compact.contains("display:block")
            && surgical_compact.contains("margin-bottom:8px"),
        "safe inline declarations must survive surgical filtering: {surgical_clean}"
    );
    assert!(
        !surgical_clean.contains("evil.example"),
        "blocked external url() must be stripped: {surgical_clean}"
    );

    // 7. Pure-CSS checkbox/radio toggle labels count as interactive controls for live Chromium QC probe
    let pure_css_html = r#"<!DOCTYPE html><html><body><input type="checkbox" id="t1"><label for="t1">Toggle</label></body></html>"#;
    assert!(
        html_forge::visual_qc::has_interactive_controls_in_html(pure_css_html),
        "pure-CSS checkbox/radio <label for> must trigger live Chromium probe instead of UNVERIFIED_NO_BROWSER"
    );
}
