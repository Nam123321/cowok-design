// @story 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (Integration tests for Story 17.2 Materials Vault, Tabular Intake, Project Sync & Quick Variations)
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::design_tournament::design_tournament_router;
use harness_daemon::routes::materials::materials_router;
use harness_daemon::routes::DaemonAppState;
use http_body_util::BodyExt;
use rusqlite::params;
use serde_json::Value;
use spec_registry::{get_sync_snapshot, SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::tempdir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_test_state() -> (tempfile::TempDir, DaemonAppState, String) {
    let dir = tempdir().expect("tempdir");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(
        dir.path().join(".cowok-design/cowok-design.sqlite3"),
        dir.path(),
    ))
    .expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 0);
    let project_id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp_millis();
    let conn = pool.connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES (?1, 'tenant-17-2', ?2, 'Story 17.2 Project', ?3, 'Brief', 'ACTIVE', ?4, ?4)",
        params![
            project_id,
            format!("proj-{}", &project_id[..8]),
            dir.path().to_string_lossy().to_string(),
            now
        ],
    )
    .expect("seed project");
    (dir, state, project_id)
}

fn editor_principal() -> FlowPrincipal {
    FlowPrincipal {
        tenant_id: "tenant-17-2".to_string(),
        user_id: "user-editor".to_string(),
        role: "editor".to_string(),
    }
}

fn viewer_principal() -> FlowPrincipal {
    FlowPrincipal {
        tenant_id: "tenant-17-2".to_string(),
        user_id: "user-viewer".to_string(),
        role: "viewer".to_string(),
    }
}

async fn send_json(
    router: axum::Router,
    method: &str,
    uri: &str,
    principal: FlowPrincipal,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let bytes = body
        .map(|v| serde_json::to_vec(&v).unwrap())
        .unwrap_or_default();
    let mut req = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .body(Body::from(bytes))
        .unwrap();
    req.extensions_mut().insert(principal);
    let resp = router.oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let raw = resp.into_body().collect().await.unwrap().to_bytes();
    let json: Value = serde_json::from_slice(&raw).unwrap_or(Value::Null);
    (status, json)
}

#[tokio::test]
async fn material_vault_crud_catalog_and_rbac_guards() {
    let (_dir, state, project_id) = setup_test_state();
    let app = materials_router().with_state(state.clone());

    // Viewer cannot mutate project materials
    let (st_viewer, _) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/project",
        viewer_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "slug": "blocked-viewer",
            "title": "Blocked",
            "plainDescription": "Viewer should fail",
            "promptTerm": "blocked",
            "materialKind": "fx_single",
            "fxChannel": "entrance",
            "payload": {}
        })),
    )
    .await;
    assert_eq!(st_viewer, StatusCode::FORBIDDEN);

    // Editor saves project material and user global material
    let (st_proj, proj_body) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/project",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "slug": "hero-combo",
            "title": "Hero Combo",
            "plainDescription": "Reveal + Spotlight",
            "promptTerm": "hero combo",
            "materialKind": "fx_combo",
            "fxChannel": "combo",
            "allowedContexts": ["hero", "card"],
            "payload": { "fxIds": ["reveal-up", "spotlight"] }
        })),
    )
    .await;
    assert_eq!(st_proj, StatusCode::OK, "resp={proj_body}");

    let (st_user, user_body) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/user-global",
        editor_principal(),
        Some(serde_json::json!({
            "slug": "star-icon",
            "title": "Star Icon",
            "plainDescription": "Monoline SVG icon",
            "promptTerm": "star icon",
            "materialKind": "icon_svg",
            "fxChannel": "data_interactive",
            "payload": {
                "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path d=\"M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z\"/></svg>"
            }
        })),
    )
    .await;
    assert_eq!(st_user, StatusCode::OK, "resp={user_body}");

    // Catalog returns all 4 scopes with >= 62 master items
    let (st_cat, cat_body) = send_json(
        app.clone(),
        "GET",
        &format!("/api/v1/materials/catalog?projectId={project_id}"),
        editor_principal(),
        None,
    )
    .await;
    assert_eq!(st_cat, StatusCode::OK);
    let data = &cat_body["data"];
    assert_eq!(data["projectMaterials"].as_array().unwrap().len(), 1);
    assert_eq!(data["userGlobalMaterials"].as_array().unwrap().len(), 1);
    assert!(data["masterCatalog"].as_array().unwrap().len() >= 62);
}

#[tokio::test]
async fn tabular_intake_routes_inline_pivot_and_blocks_airgapped_gsheet() {
    let (_dir, state, _project_id) = setup_test_state();
    let app = materials_router().with_state(state);

    let (st_tsv, tsv_body) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/tabular-intake",
        editor_principal(),
        Some(serde_json::json!({
            "sourceKind": "inline_tsv_csv",
            "inlineText": "Segment\tMRR\nEnterprise\t400\nSMB\t100\nEnterprise\t200\n",
            "targetKind": "pie"
        })),
    )
    .await;
    assert_eq!(st_tsv, StatusCode::OK, "resp={tsv_body}");
    assert_eq!(tsv_body["data"]["isRawTransactional"], true);
    assert_eq!(tsv_body["data"]["chartSpec"]["kind"], "pie");

    let (st_airgap, airgap_body) = send_json(
        app,
        "POST",
        "/api/v1/materials/tabular-intake",
        editor_principal(),
        Some(serde_json::json!({
            "sourceKind": "gsheet_url",
            "gsheetUrl": "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0",
            "localOnly": true
        })),
    )
    .await;
    assert_eq!(st_airgap, StatusCode::FORBIDDEN);
    assert_eq!(airgap_body["error"]["code"], "E_GSHEET_AIRGAPPED_BLOCKED");
}

#[tokio::test]
async fn project_sync_preview_occ_conflict_and_atomic_snap_sync_execution() {
    let (dir, state, project_id) = setup_test_state();
    let app = materials_router().with_state(state.clone());

    let screens = serde_json::json!([
        {
            "screenId": "scr-1",
            "screenTitle": "Overview",
            "astRevision": 1,
            "html": "<!DOCTYPE html><html><head><title>Overview</title></head><body><button data-ff-id=\"cta-1\" data-cowok-role=\"primary-cta\">Deploy</button><button data-ff-id=\"cta-lock\" data-cowok-role=\"primary-cta\">Keep Locked</button></body></html>",
            "lockedFfIds": ["cta-lock"]
        }
    ]);
    let changes = serde_json::json!([
        {
            "itemId": "c1",
            "category": "color_tokens",
            "selectorRole": "",
            "beforeValue": "#0057FF",
            "afterValue": "#0F766E",
            "patchPayload": { "cssVars": { "--action-primary": "#0F766E" } }
        },
        {
            "itemId": "c2",
            "category": "motion_or_micro_fx",
            "selectorRole": "primary-cta",
            "beforeValue": "none",
            "afterValue": "tactile-press",
            "patchPayload": { "dataAttrs": { "data-cowok-micro": "tactile-press" } }
        }
    ]);

    let (st_prev, prev_body) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/preview-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceScreenId": "scr-1",
            "sourceFfId": "cta-1",
            "pendingChanges": changes,
            "screens": screens
        })),
    )
    .await;
    assert_eq!(st_prev, StatusCode::OK, "resp={prev_body}");
    assert_eq!(prev_body["data"]["currentSpecRevision"], 0);

    // Stale expectedSpecRevision -> 409 SPEC_REVISION_CONFLICT
    let (st_conflict, conflict_body) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/execute-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceScreenId": "scr-1",
            "sourceFfId": "cta-1",
            "checkedItemIds": ["c1", "c2"],
            "uncheckedLocalItemIds": [],
            "expectedSpecRevision": 99,
            "screenAstRevisions": { "scr-1": 1 },
            "pendingChanges": changes,
            "screens": screens
        })),
    )
    .await;
    assert_eq!(st_conflict, StatusCode::CONFLICT);
    assert_eq!(conflict_body["error"]["code"], "SPEC_REVISION_CONFLICT");

    // Valid execute-sync commits atomic SNAP-SYNC-* + mirrors .cowok-design/specs/
    let (st_exec, exec_body) = send_json(
        app,
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/execute-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceScreenId": "scr-1",
            "sourceFfId": "cta-1",
            "checkedItemIds": ["c1", "c2"],
            "uncheckedLocalItemIds": [],
            "expectedSpecRevision": 0,
            "screenAstRevisions": { "scr-1": 1 },
            "pendingChanges": changes,
            "screens": screens
        })),
    )
    .await;
    assert_eq!(st_exec, StatusCode::OK, "resp={exec_body}");
    let snap_id = exec_body["data"]["snapshotId"].as_str().unwrap();
    assert!(snap_id.starts_with("SNAP-SYNC-"));
    assert_eq!(exec_body["data"]["skippedLockedCount"], 1);

    let conn = state.registry.pool().connection().unwrap();
    let persisted = get_sync_snapshot(&conn, "tenant-17-2", &project_id, snap_id)
        .unwrap()
        .expect("SNAP-SYNC row exists");
    assert_eq!(persisted.id, snap_id);
    assert!(dir
        .path()
        .join(".cowok-design/specs/04_DESIGN_TOKENS.md")
        .exists());
}

#[tokio::test]
async fn quick_variations_component_endpoint_returns_three_sanitized_variants() {
    let (_dir, state, project_id) = setup_test_state();
    let app = design_tournament_router().with_state(state);

    let (st, body) = send_json(
        app,
        "POST",
        "/api/v1/variations/component",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "screenId": "scr-1",
            "elementFfId": "ff-cta-primary",
            "componentArchetype": "button",
            "componentOuterHtml": "<button data-ff-id=\"ff-cta-primary\">Save</button>",
            "intent": "Make it feel tactile",
            "mode": "fx",
            "localOnly": true
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "resp={body}");
    assert_eq!(body["data"]["elementFfId"], "ff-cta-primary");
    assert_eq!(
        body["data"]["fallbackMode"],
        "deterministic_offline_presets"
    );
    assert_eq!(body["data"]["variants"].as_array().unwrap().len(), 3);
    for v in body["data"]["variants"].as_array().unwrap() {
        let patch_html = v["patchHtml"].as_str().unwrap();
        assert!(
            patch_html.contains("<button"),
            "must preserve outer tag: {patch_html}"
        );
        assert!(
            patch_html.contains("Save"),
            "must preserve inner copy: {patch_html}"
        );
        assert!(
            !patch_html.contains("<html"),
            "must not wrap in <html>: {patch_html}"
        );
        assert!(
            !patch_html.contains("<body"),
            "must not wrap in <body>: {patch_html}"
        );
    }
}

#[tokio::test]
async fn p0_1_harmonized_dtos_payload_json_defaults_and_data_url_base64() {
    let (_dir, state, project_id) = setup_test_state();
    let app = materials_router().with_state(state);

    // Project material with FE `payloadJson` (object) and omitted optional fields
    let (st1, body1) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/project",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "slug": "fe-compat-combo",
            "title": "FE Compat Combo",
            "materialKind": "fx_combo",
            "payloadJson": { "fxIds": ["reveal-up"] }
        })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK, "resp={body1}");
    assert_eq!(body1["data"]["fxChannel"], "combo");

    // User global material with JSON-encoded string `payloadJson` + SVG fragment (no <html> wrapper)
    let (st2, body2) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/user-global",
        editor_principal(),
        Some(serde_json::json!({
            "slug": "fe-svg-icon",
            "title": "FE SVG Icon",
            "materialKind": "icon_svg",
            "payloadJson": "{\"svg\":\"<svg xmlns=\\\"http://www.w3.org/2000/svg\\\" viewBox=\\\"0 0 24 24\\\"><circle cx=\\\"12\\\" cy=\\\"12\\\" r=\\\"6\\\"/></svg>\"}"
        })),
    )
    .await;
    assert_eq!(st2, StatusCode::OK, "resp={body2}");
    let svg = body2["data"]["payload"]["svg"].as_str().unwrap();
    assert!(svg.starts_with("<svg"), "svg={svg}");
    assert!(!svg.contains("<html"), "svg must not be wrapped: {svg}");

    // Tabular intake using FE unified `payload` field
    let (st3, body3) = send_json(
        app.clone(),
        "POST",
        "/api/v1/materials/tabular-intake",
        editor_principal(),
        Some(serde_json::json!({
            "sourceKind": "inline_tsv_csv",
            "payload": "Region\tARR\nAPAC\t120\nEMEA\t240\n",
            "targetKind": "bar"
        })),
    )
    .await;
    assert_eq!(st3, StatusCode::OK, "resp={body3}");
    assert_eq!(body3["data"]["tableSpec"]["sourceMeta"]["isPivoted"], false);

    // Preview-sync & execute-sync accept `projectId` in body without 422
    let (st4, body4) = send_json(
        app,
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/preview-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "sourceScreenId": "scr-1",
            "sourceFfId": "cta-1",
            "pendingChanges": [{
                "itemId": "c1",
                "category": "color_tokens",
                "selectorRole": "",
                "beforeValue": "#000000",
                "afterValue": "#111111",
                "patchPayload": { "cssVars": { "--ink": "#111111" } }
            }]
        })),
    )
    .await;
    assert_eq!(st4, StatusCode::OK, "resp={body4}");
}

#[tokio::test]
async fn p0_2_tabular_intake_requires_editor_role_and_ssrf_ip_guard_blocks_private_ranges() {
    let (_dir, state, _project_id) = setup_test_state();
    let app = materials_router().with_state(state);

    let (st_viewer, _) = send_json(
        app,
        "POST",
        "/api/v1/materials/tabular-intake",
        viewer_principal(),
        Some(serde_json::json!({
            "sourceKind": "inline_tsv_csv",
            "payload": "A\tB\n1\t2\n"
        })),
    )
    .await;
    assert_eq!(st_viewer, StatusCode::FORBIDDEN);

    use harness_daemon::routes::materials::is_globally_routable_ip;
    use std::net::IpAddr;
    for blocked in [
        "127.0.0.1",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "192.0.2.1",
        "::1",
        "::",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "2001:db8::1",
    ] {
        let ip: IpAddr = blocked.parse().unwrap();
        assert!(
            !is_globally_routable_ip(ip),
            "must reject non-public IP {blocked}"
        );
    }
    for allowed in ["142.250.190.46", "8.8.8.8", "2607:f8b0:4005:80b::200e"] {
        let ip: IpAddr = allowed.parse().unwrap();
        assert!(
            is_globally_routable_ip(ip),
            "must allow public IP {allowed}"
        );
    }
}

#[tokio::test]
async fn p0_3_preserves_disk_specs_uses_correlated_subquery_and_enforces_tx_ast_occ() {
    let (dir, state, project_id) = setup_test_state();
    let app = materials_router().with_state(state.clone());

    // 1. Pre-seed an existing spec on disk (without any hidden_spec_documents row yet)
    let specs_dir = dir.path().join(".cowok-design/specs");
    std::fs::create_dir_all(&specs_dir).unwrap();
    let spec_path = specs_dir.join("04_DESIGN_TOKENS.md");
    std::fs::write(
        &spec_path,
        "# 04_DESIGN_TOKENS\n\n- Original Brand Primary: #0057FF\n",
    )
    .unwrap();

    // 2. Seed two revisions of screen_artifact_patches for scr-db (rev 1 and rev 2)
    let now = Utc::now().timestamp_millis();
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO screen_artifact_patches (
                id, tenant_id, project_id, screen_id, ast_revision,
                base_artifact_sha, result_artifact_sha, ff_id, op_kind,
                apply_tier, reconciled_ff_ids, payload_json, html_snapshot,
                locked_rule_json, created_at
             ) VALUES (?1, 'tenant-17-2', ?2, 'scr-db', 1, 'a', 'b', 'cta-1', 'TOKEN_SWAP', 'INSTANT_UNDO', 0, '{}',
                '<!DOCTYPE html><html><head></head><body><button data-ff-id=\"cta-1\" data-cowok-role=\"primary-cta\">Rev1</button></body></html>', NULL, ?3)",
            params![Uuid::new_v4().to_string(), project_id, now],
        ).unwrap();
        conn.execute(
            "INSERT INTO screen_artifact_patches (
                id, tenant_id, project_id, screen_id, ast_revision,
                base_artifact_sha, result_artifact_sha, ff_id, op_kind,
                apply_tier, reconciled_ff_ids, payload_json, html_snapshot,
                locked_rule_json, created_at
             ) VALUES (?1, 'tenant-17-2', ?2, 'scr-db', 2, 'b', 'c', 'cta-1', 'TOKEN_SWAP', 'INSTANT_UNDO', 0, '{}',
                '<!DOCTYPE html><html><head></head><body><button data-ff-id=\"cta-1\" data-cowok-role=\"primary-cta\">Rev2 Latest</button></body></html>', NULL, ?3)",
            params![Uuid::new_v4().to_string(), project_id, now + 1],
        ).unwrap();
    }

    let changes = serde_json::json!([{
        "itemId": "c1",
        "category": "color_tokens",
        "selectorRole": "",
        "beforeValue": "#0057FF",
        "afterValue": "#0F766E",
        "patchPayload": { "cssVars": { "--action-primary": "#0F766E" } }
    }]);

    // 3. Stale screenAstRevisions (expects rev 1 while DB has rev 2) -> 409 SPEC_REVISION_CONFLICT with ZERO partial writes
    let (st_stale, stale_body) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/execute-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "sourceScreenId": "scr-db",
            "sourceFfId": "cta-1",
            "checkedItemIds": ["c1"],
            "uncheckedLocalItemIds": [],
            "expectedSpecRevision": 0,
            "screenAstRevisions": { "scr-db": 1 },
            "pendingChanges": changes
        })),
    )
    .await;
    assert_eq!(st_stale, StatusCode::CONFLICT, "resp={stale_body}");
    assert_eq!(stale_body["error"]["code"], "SPEC_REVISION_CONFLICT");

    // 4. Matching screenAstRevisions (rev 2) succeeds and preserves original disk spec content!
    let (st_ok, ok_body) = send_json(
        app,
        "POST",
        &format!("/api/v1/projects/{project_id}/specs/execute-sync"),
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "sourceScreenId": "scr-db",
            "sourceFfId": "cta-1",
            "checkedItemIds": ["c1"],
            "uncheckedLocalItemIds": [],
            "expectedSpecRevision": 0,
            "screenAstRevisions": { "scr-db": 2 },
            "pendingChanges": changes
        })),
    )
    .await;
    assert_eq!(st_ok, StatusCode::OK, "resp={ok_body}");

    let updated_disk_spec = std::fs::read_to_string(&spec_path).unwrap();
    assert!(
        updated_disk_spec.contains("Original Brand Primary: #0057FF"),
        "existing disk spec content must be preserved: {updated_disk_spec}"
    );
    assert!(
        updated_disk_spec.contains("## Synced Updates (rev 1)"),
        "synced section must be appended: {updated_disk_spec}"
    );
}

#[tokio::test]
async fn p1_3_quick_variations_honors_intent_normal_fallback_mode_and_preserves_outer_html() {
    let (_dir, state, project_id) = setup_test_state();
    let app = design_tournament_router().with_state(state);

    // Normal deterministic run (localOnly: false) -> fallbackMode omitted (None)
    let (st_fx, body_fx) = send_json(
        app.clone(),
        "POST",
        "/api/v1/variations/component",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "screenId": "scr-1",
            "elementFfId": "ff-cta-primary",
            "componentArchetype": "button",
            "componentOuterHtml": "<button data-ff-id=\"ff-cta-primary\" class=\"btn\">Deploy Now</button>",
            "intent": "tactile glow border",
            "mode": "fx",
            "localOnly": false
        })),
    )
    .await;
    assert_eq!(st_fx, StatusCode::OK, "resp={body_fx}");
    assert!(
        body_fx["data"].get("fallbackMode").is_none(),
        "normal deterministic engine must omit fallbackMode: {body_fx}"
    );
    for v in body_fx["data"]["variants"].as_array().unwrap() {
        let patch_html = v["patchHtml"].as_str().unwrap();
        assert!(patch_html.contains("<button"), "got: {patch_html}");
        assert!(patch_html.contains("Deploy Now"), "got: {patch_html}");
        assert!(!patch_html.contains("<html"), "got: {patch_html}");
        assert!(v["rationale"]
            .as_str()
            .unwrap()
            .contains("tactile glow border"));
    }

    // Icon mode with intent="pulse analytics" prioritizes Pulse Signal first and preserves button copy
    let (st_icon, body_icon) = send_json(
        app,
        "POST",
        "/api/v1/variations/component",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "screenId": "scr-1",
            "elementFfId": "ff-metric-btn",
            "componentArchetype": "button",
            "componentOuterHtml": "<button data-ff-id=\"ff-metric-btn\">Live Telemetry</button>",
            "intent": "pulse analytics",
            "mode": "icon",
            "localOnly": false
        })),
    )
    .await;
    assert_eq!(st_icon, StatusCode::OK, "resp={body_icon}");
    let first_variant = &body_icon["data"]["variants"][0];
    assert!(
        first_variant["label"]
            .as_str()
            .unwrap()
            .contains("Pulse Signal"),
        "intent should prioritize Pulse Signal first: {first_variant}"
    );
    let icon_patch = first_variant["patchHtml"].as_str().unwrap();
    assert!(icon_patch.contains("<svg"), "got: {icon_patch}");
    assert!(
        icon_patch.contains("Live Telemetry"),
        "must preserve inner text: {icon_patch}"
    );
    assert!(
        !icon_patch.contains("<html"),
        "must not wrap in <html>: {icon_patch}"
    );
}
