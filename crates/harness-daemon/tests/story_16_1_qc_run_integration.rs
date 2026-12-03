// @story 16.1
// @implements AC-04, AC-05 (POST /api/v1/qc/run Interactive Contract Linter + BoundedDomExecutionProbe Integration)

use std::sync::Arc;

use axum::{body::Body, extract::Request, http::StatusCode};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::visual_qc::{evaluate_qc_for_project_with_probe, QcRunRequest};
use harness_daemon::{build_router, DaemonAppState};
use html_forge::visual_qc::{DomProbeControlObservation, QcTargetKind, QcVerdict};
use http_body_util::BodyExt;
use serde_json::json;
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_daemon(tmp: &TempDir) -> (Arc<DaemonAppState>, axum::Router, String) {
    let db_path = tmp.path().join(".cowok-design/story_16_1_qc.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let editor_tok = format!("sess-161-{}", Uuid::new_v4());
    state.auth.insert_session(
        editor_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-161".into(),
            user_id: "auditor-161".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    (state, router, editor_tok)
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

#[tokio::test]
async fn qc_run_rejects_unpaired_contracts_and_dead_interactive_controls_fail_closed() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, tok) = setup_daemon(&tmp);

    let (st_proj, proj_res) = send_json(
        &router,
        "POST",
        "/api/v1/projects",
        &tok,
        Some(json!({
            "slug": "story-16-1-qc",
            "name": "Story 16.1 QC",
            "product_brief": "Interactive DOM probe integration"
        })),
    )
    .await;
    assert_eq!(st_proj, StatusCode::CREATED);
    let project_id = proj_res["id"].as_str().unwrap().to_string();

    // 1. Unpaired modal-open triggers fail-closed FAIL even with forceNoBrowser: true
    let (st_unpaired, res_unpaired) = send_json(
        &router,
        "POST",
        "/api/v1/qc/run",
        &tok,
        Some(json!({
            "projectId": project_id,
            "targetKind": "APP_SCREEN",
            "targetId": "v6-unpaired",
            "html": "<main><button data-cowok-modal-open='missing-modal'>Preview</button></main>",
            "viewports": [1440],
            "forceNoBrowser": true
        })),
    )
    .await;
    assert_eq!(st_unpaired, StatusCode::OK, "body={res_unpaired}");
    assert_eq!(res_unpaired["data"]["verdict"], json!("FAIL"));
    assert_eq!(
        res_unpaired["data"]["interactiveQc"]["linterPassed"],
        json!(false)
    );
    assert!(res_unpaired["data"]["issues"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["ruleId"] == json!("R28_UNPAIRED_INTERACTIVE_TARGET")));

    // 1b. Security P0: External HTTP clients MUST NOT be able to forge `probeObservations` over HTTP
    let (st_forged, res_forged) = send_json(
        &router,
        "POST",
        "/api/v1/qc/run",
        &tok,
        Some(json!({
            "projectId": project_id,
            "targetKind": "APP_SCREEN",
            "targetId": "v6-forged-probe",
            "html": "<main><button id='dead-btn'>Click Me</button></main>",
            "viewports": [1440],
            "forceNoBrowser": false,
            "probeObservations": [{
                "selector": "#dead-btn",
                "controlKind": "button",
                "transitioned": true,
                "ariaOrDomChanged": true,
                "visualStyleChanged": true,
                "reducedMotionActive": false,
                "navigationIntercepted": false
            }]
        })),
    )
    .await;
    assert_eq!(
        st_forged,
        StatusCode::UNPROCESSABLE_ENTITY,
        "HTTP forged probeObservations must be rejected: {res_forged}"
    );

    // 2. Dead interactive control observation via internal Rust API triggers fail-closed P0 DEAD_INTERACTIVE_CONTROL
    let dead_req = QcRunRequest {
        project_id: project_id.clone(),
        target_kind: QcTargetKind::AppScreen,
        target_id: "v6-dead-control".to_string(),
        html: "<main><button id='dead-btn'>Click Me</button></main>".to_string(),
        constraints_json: "{}".to_string(),
        viewports: vec![1440],
        fixture_ref: "default".to_string(),
        geometry_nodes: vec![],
        flow_nodes: vec![],
        flow_edges: vec![],
        reference_rgba: None,
        candidate_rgba: None,
        frame_width: 0,
        frame_height: 0,
        ssim_threshold: 0.92,
        force_refresh: false,
        force_no_browser: false,
    };
    let dead_obs = vec![DomProbeControlObservation {
        selector: "#dead-btn".to_string(),
        control_kind: "button".to_string(),
        transitioned: false,
        aria_or_dom_changed: false,
        visual_style_changed: false,
        reduced_motion_active: false,
        navigation_intercepted: true,
    }];
    let res_dead = evaluate_qc_for_project_with_probe(&state, dead_req, false, &dead_obs)
        .await
        .expect("evaluate dead control");
    if harness_daemon::routes::visual_qc::shared_cdp_evaluator().can_attempt_cdp() {
        assert_eq!(res_dead.verdict, QcVerdict::Fail);
        let iqc = res_dead.interactive_qc.as_ref().expect("interactive_qc");
        assert_eq!(
            serde_json::to_value(iqc.probe_status).unwrap(),
            json!("FAILED_DEAD_CONTROL")
        );
        assert!(iqc.navigation_intercepted);
        assert!(res_dead
            .issues
            .iter()
            .any(|i| i.rule_id == "R27_DEAD_INTERACTIVE_CONTROL"));
    }

    // 3. Reduced-motion ARIA transition passes cleanly via internal Rust API when wired
    let rm_req = QcRunRequest {
        project_id: project_id.clone(),
        target_kind: QcTargetKind::AppScreen,
        target_id: "v6-reduced-motion-ok".to_string(),
        html: "<main><div data-cowok-motion='tabs'><button data-cowok-tab='t1'>T1</button><div data-cowok-tab-panel='t1'>P1</div></div></main>".to_string(),
        constraints_json: "{}".to_string(),
        viewports: vec![1440],
        fixture_ref: "default".to_string(),
        geometry_nodes: vec![],
        flow_nodes: vec![],
        flow_edges: vec![],
        reference_rgba: None,
        candidate_rgba: None,
        frame_width: 0,
        frame_height: 0,
        ssim_threshold: 0.92,
        force_refresh: false,
        force_no_browser: false,
    };
    let rm_obs = vec![DomProbeControlObservation {
        selector: "[data-cowok-tab=\"t1\"]".to_string(),
        control_kind: "tabs".to_string(),
        transitioned: false,
        aria_or_dom_changed: true,
        visual_style_changed: false,
        reduced_motion_active: true,
        navigation_intercepted: false,
    }];
    let res_rm = evaluate_qc_for_project_with_probe(&state, rm_req.clone(), true, &rm_obs)
        .await
        .expect("evaluate reduced motion");
    if harness_daemon::routes::visual_qc::shared_cdp_evaluator().can_attempt_cdp() {
        assert_eq!(res_rm.verdict, QcVerdict::Pass);
        let iqc = res_rm.interactive_qc.as_ref().expect("interactive_qc");
        assert_eq!(
            serde_json::to_value(iqc.probe_status).unwrap(),
            json!("PASSED")
        );
        assert!(iqc.reduced_motion_checked);

        // MEDIUM-6: Cache hit on identical live-probed request must NOT clobber interactiveQc to UNVERIFIED_NO_BROWSER!
        let res_cached = evaluate_qc_for_project_with_probe(&state, rm_req, true, &rm_obs)
            .await
            .expect("evaluate cached reduced motion");
        assert!(res_cached.cache_hit);
        assert_eq!(res_cached.verdict, QcVerdict::Pass);
        let cached_iqc = res_cached
            .interactive_qc
            .as_ref()
            .expect("cached interactive_qc");
        assert_eq!(
            serde_json::to_value(cached_iqc.probe_status).unwrap(),
            json!("PASSED")
        );
    } else {
        let iqc = res_rm.interactive_qc.as_ref().expect("interactive_qc");
        assert_eq!(
            serde_json::to_value(iqc.probe_status).unwrap(),
            json!("UNVERIFIED_NO_BROWSER")
        );
    }

    // HIGH-2: POST /api/v1/tournament/start accepts briefAnchor, propagates creativeLane + briefAnchorPassed
    let (st_tourn, res_tourn) = send_json(
        &router,
        "POST",
        "/api/v1/tournament/start",
        &tok,
        Some(json!({
            "projectId": project_id,
            "prompt": "Workflow Canvas & Deploy Studio",
            "briefAnchor": {
                "primaryGoal": "Ship interactive workflow builder",
                "requiredEntities": ["Workflow Canvas", "Deploy"],
                "forbiddenDriftTokens": ["Crypto Casino"]
            },
            "branchOverrides": [
                {
                    "axis": "INFORMATION_DENSITY",
                    "initialHtml": "<!DOCTYPE html><html><body><main data-ff-id='ff-main'><h1>Ship interactive workflow builder</h1><p>Workflow Canvas &amp; Deploy</p></main></body></html>"
                },
                {
                    "axis": "NAVIGATION_TOPOLOGY",
                    "initialHtml": "<!DOCTYPE html><html><body><header><nav><ul><li>Lobby</li><li>Slots</li><li>Poker</li></ul></nav></header><aside><dl><dt>Jackpot</dt><dd>$999</dd></dl></aside><section data-ff-id='ff-casino'><article><h1>Crypto Casino</h1><table><thead><tr><th>Game</th></tr></thead><tbody><tr><td>Roulette</td></tr></tbody></table></article></section></body></html>"
                }
            ]
        })),
    )
    .await;
    assert_eq!(st_tourn, StatusCode::OK, "body={res_tourn}");
    let t_variants = res_tourn["data"]["variants"].as_array().unwrap();
    assert_eq!(t_variants.len(), 4);
    assert_eq!(t_variants[0]["creativeLane"], json!("MONUMENTAL_CLARITY"));
    assert_eq!(t_variants[0]["briefAnchorPassed"], json!(true));
    assert_eq!(t_variants[1]["creativeLane"], json!("LIVING_GENUI"));
    assert_eq!(t_variants[1]["briefAnchorPassed"], json!(false));

    let llm_prompt = harness_daemon::routes::design_tournament::build_axis_llm_prompt_with_anchor(
        "Workflow Canvas Studio",
        bot_fleet::design_tournament::DesignAxis::InteractionRhythm,
        "",
        None,
        Some(&bot_fleet::design_tournament::BriefAnchorContract {
            primary_goal: "Ship interactive workflow builder".to_string(),
            required_entities: vec!["Workflow Canvas".to_string()],
            forbidden_drift_tokens: vec!["Crypto Casino".to_string()],
        }),
    );
    assert!(llm_prompt.contains("WILDCARD_MOONSHOT"));
    assert!(llm_prompt.contains("BriefAnchorContract"));
    assert!(llm_prompt.contains("Workflow Canvas"));
    assert!(llm_prompt.contains("@media print"));
}
