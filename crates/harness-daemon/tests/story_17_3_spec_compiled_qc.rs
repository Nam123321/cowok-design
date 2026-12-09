// @story 17.3
// @implements AC-01, AC-02, AC-03, AC-04, AC-05
use std::collections::BTreeMap;
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use constraint_engine::spec_compiler::{
    compute_active_waivers_sha256, ActiveDesignWaiver, DeclaredDisplayMode, RulePrecedenceTier,
    SpecCompileInput, SpecConstraintCompiler,
};
use constraint_engine::ConstraintSeverity;
use domain::{CanonicalSpecKey, ProvenanceStatus};
use flow_graph::synthesizer::{
    parse_target_personas_from_brief_markdown, synthesize_offline_deterministic_fallback,
    FlowSynthesizeRequest, ScreenSeedInput, FMEA_EDGE_CASE_CLASSES, REAL_USER_8D,
};
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::brand_assets_ingest::sanitize_svg_strict;
use harness_daemon::routes::legacy_proposals::{
    compensate_failed_revert_swap, reconcile_incomplete_revert_journals,
};
use harness_daemon::synthesis::{synthesize_nine_specs, SynthesizeSpecsRequest};
use harness_daemon::{build_router, DaemonAppState};
use html_forge::brand_studio::{generate_spec_driven_brand_proposals, SpecBrandSeed};
use html_forge::visual_qc::{
    build_waiver_aware_constraints_json, compute_layout_sha1, evaluate_layer2_spec_compiled_rules,
    is_layer1_non_waivable_rule, DynamicRuleStatus, QcActiveDesignWaiver, QcCompiledRuleMeta,
    QcDeclaredMode, QcSemanticTokenContract, QcVerdict, SpecCompiledQcContract, QC_RULE_CATALOG,
};
use http_body_util::BodyExt;
use rusqlite::{params, TransactionBehavior};
use spec_registry::sync::{
    atomic_write_spec_file, read_jailed_spec_bytes, resolve_jailed_spec_path,
};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_test_daemon() -> (TempDir, Arc<SpecRegistry>, DaemonAppState, Uuid, String) {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join(".cowok-design/cowok-design.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open SqlitePool");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_id = Uuid::new_v4();
    let ws_root = dir
        .path()
        .canonicalize()
        .expect("canon")
        .display()
        .to_string();
    let now_ms = chrono::Utc::now().timestamp_millis();

    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (
                id, tenant_id, name, slug, workspace_root, status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?6)",
            params![
                project_id.to_string(),
                "tenant-story-17-3",
                "Story 17.3 Spec-Compiled QC Project",
                format!("proj-17-3-{}", &project_id.simple().to_string()[..8]),
                ws_root,
                now_ms,
            ],
        )
        .expect("insert project");
    }

    let state = DaemonAppState::new(registry.clone(), "127.0.0.1".to_string(), 4170);
    let session_token = format!("sess-17-3-{}", Uuid::new_v4());
    state.auth.insert_session(
        session_token.clone(),
        FlowPrincipal {
            tenant_id: "tenant-story-17-3".to_string(),
            user_id: "designer-17-3".to_string(),
            role: "editor".to_string(),
        },
        chrono::Utc::now().timestamp() + 3600,
    );
    (dir, registry, state, project_id, session_token)
}

#[test]
fn tc_17_3_01_canonical_9_fe_uiux_specs_and_legacy_read_compat_jail() {
    let dir = TempDir::new().expect("tempdir");
    let root = dir.path();

    // 1. Canonical 9 FE/UIUX Living Spec filenames and legacy alias mapping
    let expected = [
        (
            CanonicalSpecKey::PRODUCT_BRIEF,
            "01_PRODUCT_BRIEF.md",
            "01-product-overview.md",
        ),
        (
            CanonicalSpecKey::BRAND_IDENTITY,
            "02_BRAND_IDENTITY.md",
            "09-data-and-copy.md",
        ),
        (
            CanonicalSpecKey::UX_FLOW,
            "03_UX_FLOW.md",
            "03-ui-ux-spec.md",
        ),
        (
            CanonicalSpecKey::DESIGN_TOKENS,
            "04_DESIGN_TOKENS.md",
            "04-architecture.md",
        ),
        (
            CanonicalSpecKey::SCREEN_SPECS,
            "05_SCREEN_SPECS.md",
            "05-epics-and-stories.md",
        ),
        (
            CanonicalSpecKey::DATA_CONTRACT,
            "06_DATA_CONTRACT.md",
            "02-database-spec.md",
        ),
        (
            CanonicalSpecKey::COMPONENT_REGISTRY,
            "07_COMPONENT_REGISTRY.md",
            "06-cross-dependencies.md",
        ),
        (
            CanonicalSpecKey::INTERACTION_STATES,
            "08_INTERACTION_STATES.md",
            "07-api-guidelines.md",
        ),
        (
            CanonicalSpecKey::QA_ACCEPTANCE,
            "09_QA_ACCEPTANCE.md",
            "08-security-tenancy.md",
        ),
    ];
    for (key, canonical, legacy) in expected {
        assert_eq!(key.as_str(), canonical);
        assert_eq!(key.legacy_alias(), legacy);
        assert_eq!(CanonicalSpecKey::parse(canonical).unwrap(), key);
        assert_eq!(CanonicalSpecKey::parse(legacy).unwrap(), key);
    }

    // 2. Canonical writes land under .cowok-design/specs/
    let written = atomic_write_spec_file(
        root,
        CanonicalSpecKey::PRODUCT_BRIEF,
        Uuid::new_v4(),
        b"# 01 Product Brief\n- [CONFIRMED] Persona: Clinical Operations Manager\n",
    )
    .expect("atomic write");
    assert!(written
        .to_string_lossy()
        .contains(".cowok-design/specs/01_PRODUCT_BRIEF.md"));
    let resolved =
        resolve_jailed_spec_path(root, CanonicalSpecKey::PRODUCT_BRIEF).expect("resolve");
    assert!(resolved.ends_with(".cowok-design/specs/01_PRODUCT_BRIEF.md"));

    // 3. Pre-existing legacy product/specs/ workspace remains non-destructively readable
    let legacy_dir = TempDir::new().expect("legacy tempdir");
    let legacy_specs = legacy_dir.path().join("product/specs");
    std::fs::create_dir_all(&legacy_specs).expect("mkdir legacy");
    std::fs::write(
        legacy_specs.join("01-product-overview.md"),
        b"# Legacy Overview\n",
    )
    .expect("write legacy");
    let legacy_bytes = read_jailed_spec_bytes(legacy_dir.path(), CanonicalSpecKey::PRODUCT_BRIEF)
        .expect("read legacy")
        .expect("some bytes");
    assert_eq!(legacy_bytes, b"# Legacy Overview\n");

    // 4. Symlink inside .cowok-design/specs/ is strictly rejected (O_NOFOLLOW)
    let outside = dir.path().join("outside-secret.md");
    std::fs::write(&outside, b"TOP_SECRET").expect("outside");
    let symlink_target = root.join(".cowok-design/specs/02_BRAND_IDENTITY.md");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &symlink_target).expect("symlink");
    let err = read_jailed_spec_bytes(root, CanonicalSpecKey::BRAND_IDENTITY);
    assert!(err.is_err(), "symlink escape must be denied");
}

#[tokio::test]
async fn tc_17_3_02_persona_grounded_flow_synthesis_real_user_8d_e1_e6_and_airgapped_fallback() {
    let brief_md = r#"# 01 · Product Brief
- [CONFIRMED] Persona: Compliance Auditor (reviews quarterly risk filings under tight deadlines)
- [CONFIRMED] Persona: Operations Coordinator (triage queue operator on mobile and desktop)
- [MISSING] Export retention SLA window for archived audit trails
"#;
    let parsed_personas = parse_target_personas_from_brief_markdown(brief_md);
    assert!(parsed_personas.len() >= 2);
    assert!(parsed_personas
        .iter()
        .any(|p| p.name.contains("Compliance Auditor") || p.role.contains("Compliance Auditor")));

    let inferred_personas = parse_target_personas_from_brief_markdown("");
    assert!(!inferred_personas.is_empty());
    assert!(inferred_personas
        .iter()
        .all(|p| p.provenance.contains("INFERRED")));

    let req = FlowSynthesizeRequest {
        project_id: Uuid::new_v4().to_string(),
        brief_summary: brief_md.to_string(),
        max_default_cluster_nodes: 8,
        include_fmea_branches: true,
        screens: vec![
            ScreenSeedInput {
                screen_key: "login".to_string(),
                title: "Sign In".to_string(),
                route_path: Some("/login".to_string()),
                persona_dimension: Some("Compliance Auditor".to_string()),
                fmea_failure_mode: None,
                severity_band: None,
            },
            ScreenSeedInput {
                screen_key: "dashboard".to_string(),
                title: "Risk Dashboard".to_string(),
                route_path: Some("/dashboard".to_string()),
                persona_dimension: Some("Operations Coordinator".to_string()),
                fmea_failure_mode: None,
                severity_band: None,
            },
            ScreenSeedInput {
                screen_key: "filing-detail".to_string(),
                title: "Filing Detail".to_string(),
                route_path: Some("/filings/:id".to_string()),
                persona_dimension: Some("Compliance Auditor".to_string()),
                fmea_failure_mode: None,
                severity_band: None,
            },
        ],
        candidate_edges: Vec::new(),
        target_personas: parsed_personas,
        spec_provenance_gaps: vec!["Export retention SLA window".to_string()],
        local_only: true,
    };
    let output = synthesize_offline_deterministic_fallback(&req).expect("offline fallback");
    assert!(output.summary.offline_fallback_used);
    assert_eq!(output.summary.float_leak_count, 0);
    assert_eq!(
        output.summary.real_user_dimensions.len(),
        REAL_USER_8D.len()
    );
    assert_eq!(
        output.summary.edge_case_classes_covered.len(),
        FMEA_EDGE_CASE_CLASSES.len()
    );
    assert!(!output.summary.active_personas.is_empty());
    assert!(!output.summary.surfaced_unknowns.is_empty());
    assert!(output.summary.primary_cluster_count <= 8);

    // Live HTTP test against POST /api/v1/flows/synthesize with localOnly airgapped deterministic path
    let (dir, _registry, state, project_id, session_token) = setup_test_daemon();
    atomic_write_spec_file(
        dir.path(),
        CanonicalSpecKey::PRODUCT_BRIEF,
        Uuid::new_v4(),
        brief_md.as_bytes(),
    )
    .expect("write brief");

    let app = build_router(state);
    let body = serde_json::json!({
        "projectId": project_id.to_string(),
        "briefSummary": "Clinical risk compliance workbench",
        "localOnly": true,
        "screens": [
            { "screenKey": "intake", "title": "Intake Queue", "routePath": "/intake" },
            { "screenKey": "review", "title": "Review Workbench", "routePath": "/review" }
        ]
    });
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/flows/synthesize")
                .header("host", "127.0.0.1:4170")
                .header("x-cowok-session-token", session_token)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .expect("req"),
        )
        .await
        .expect("oneshot");
    assert_eq!(resp.status(), StatusCode::OK);
}

#[test]
fn tc_17_3_03_spec_constraint_compiler_1mode_vs_4mode_isolation_and_provenance_gating() {
    let (_dir, registry, _state, project_a, _tok) = setup_test_daemon();
    let project_b = Uuid::new_v4();
    let now_ms = chrono::Utc::now().timestamp_millis();

    let mut conn = registry.pool().connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, name, slug, workspace_root, status, created_at, updated_at)
         VALUES (?1, 'tenant-b', '4-Mode Project', ?2, '/tmp/proj-b', 'active', ?3, ?3)",
        params![
            project_b.to_string(),
            format!("proj-b-{}", &project_b.simple().to_string()[..8]),
            now_ms
        ],
    )
    .expect("insert project B");

    // Project A: 1-mode ("light-only") with CONFIRMED brand identity, INFERRED tokens, MISSING states
    let mut specs_a = BTreeMap::new();
    specs_a.insert(
        "02_BRAND_IDENTITY.md".to_string(),
        "# 02 Brand Identity\n- [CONFIRMED] Theme Modes: light-only\n".to_string(),
    );
    specs_a.insert(
        "04_DESIGN_TOKENS.md".to_string(),
        "# 04 Design Tokens\n- [INFERRED] --bg-surface: #FFFFFF\n".to_string(),
    );
    specs_a.insert(
        "08_INTERACTION_STATES.md".to_string(),
        "# 08 Interaction States\n- [MISSING] Pending empty state copy\n".to_string(),
    );
    let input_a = SpecCompileInput {
        tenant_id: "tenant-story-17-3".to_string(),
        project_id: project_a.to_string(),
        spec_documents: specs_a,
        brand_assets: Vec::new(),
        active_waivers: Vec::new(),
        registered_fx_kinds: Vec::new(),
        explicit_declared_modes: vec![DeclaredDisplayMode {
            mode_id: "light-only".to_string(),
            label: "Light Only".to_string(),
            contrast_floor_bps: 450,
            surface_token: Some("--bg-surface".to_string()),
            text_token: Some("--text-primary".to_string()),
            provenance: ProvenanceStatus::Confirmed,
        }],
        compiled_at: now_ms,
        deliverable_kind: None,
        capsule_id: None,
        pattern_entries: Vec::new(),
    };
    let contract_a =
        SpecConstraintCompiler::compile_and_persist(&mut conn, &input_a).expect("compile A");
    assert_eq!(contract_a.declared_modes.len(), 1);
    assert_eq!(contract_a.declared_modes[0].mode_id, "light-only");

    // Project B: 4-mode ("warm", "dim", "night", "low-chroma")
    let modes_b: Vec<DeclaredDisplayMode> = ["warm", "dim", "night", "low-chroma"]
        .iter()
        .map(|m| DeclaredDisplayMode {
            mode_id: (*m).to_string(),
            label: (*m).to_string(),
            contrast_floor_bps: 450,
            surface_token: Some("--bg-surface".to_string()),
            text_token: Some("--text-primary".to_string()),
            provenance: ProvenanceStatus::Confirmed,
        })
        .collect();
    let input_b = SpecCompileInput {
        tenant_id: "tenant-b".to_string(),
        project_id: project_b.to_string(),
        spec_documents: BTreeMap::new(),
        brand_assets: Vec::new(),
        active_waivers: Vec::new(),
        registered_fx_kinds: Vec::new(),
        explicit_declared_modes: modes_b,
        compiled_at: now_ms,
        deliverable_kind: None,
        capsule_id: None,
        pattern_entries: Vec::new(),
    };
    let contract_b =
        SpecConstraintCompiler::compile_and_persist(&mut conn, &input_b).expect("compile B");
    assert_eq!(contract_b.declared_modes.len(), 4);

    // Verify strict DB isolation in V43 compiled_spec_constraints
    let count_a: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM compiled_spec_constraints WHERE tenant_id = ?1 AND project_id = ?2",
            params!["tenant-story-17-3", project_a.to_string()],
            |r| r.get(0),
        )
        .expect("count A");
    let count_b: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM compiled_spec_constraints WHERE tenant_id = 'tenant-b' AND project_id = ?1",
            params![project_b.to_string()],
            |r| r.get(0),
        )
        .expect("count B");
    assert_eq!(count_a, 6);
    assert_eq!(count_b, 6);

    // Verify ProvenanceStatus gating: CONFIRMED -> BLOCKER, INFERRED -> WARN, MISSING -> INFO
    let r31 = contract_a
        .rules
        .iter()
        .find(|r| r.rule_code == "R31")
        .unwrap();
    assert_eq!(
        r31.precedence_tier,
        RulePrecedenceTier::ConfirmedProjectSpecSsot
    );
    assert_eq!(r31.effective_severity, ConstraintSeverity::Blocker);
    let r32 = contract_a
        .rules
        .iter()
        .find(|r| r.rule_code == "R32")
        .unwrap();
    assert_eq!(r32.effective_severity, ConstraintSeverity::Warn);
    let r35 = contract_a
        .rules
        .iter()
        .find(|r| r.rule_code == "R35")
        .unwrap();
    assert_eq!(r35.effective_severity, ConstraintSeverity::Info);
}

#[test]
fn tc_17_3_04_two_layer_visual_qc_r31_r36_waiver_pass_non_waivable_layer1_and_cache_bust() {
    // 1. All 54 catalog rules registered (R01..R30 Layer 1 + R31..R36 Layer 2 + R37..R54 Cognitive, Visual & Runtime Heuristics)
    assert_eq!(QC_RULE_CATALOG.len(), 54);
    assert!(is_layer1_non_waivable_rule("R03"));
    assert!(is_layer1_non_waivable_rule(
        "R11_CROSS_ORIGIN_IFRAME_SANDBOX"
    ));
    assert!(is_layer1_non_waivable_rule("R46_RUNTIME_PAGE_ERROR"));
    assert!(is_layer1_non_waivable_rule("R47_INVISIBLE_STAGE_CANVAS"));
    assert!(is_layer1_non_waivable_rule("R48_CSS_BACKDROP_ROOT_TRAP"));
    assert!(is_layer1_non_waivable_rule("R54_SHORT_WIDE_VIEWPORT_FIT"));
    assert!(!is_layer1_non_waivable_rule("R31"));
    assert!(!is_layer1_non_waivable_rule("R36"));

    // 2. Contract with 4 custom display modes (ZERO hardcoded Light/Dark)
    let html = r#"<main data-theme="warm" data-modes="warm dim night low-chroma" data-view-state="DEFAULT">
        <section data-ff-id="hero-cta-1" style="background:#FF00FF;color:#111111">Hero</section>
        <template data-state="LOADING"></template>
        <template data-state="EMPTY"></template>
        <template data-state="ERROR"></template>
    </main>"#;
    let html_sha = html_forge::compute_sha256_hex(html.as_bytes());

    let mode_ids = vec![
        "warm".to_string(),
        "dim".to_string(),
        "night".to_string(),
        "low-chroma".to_string(),
    ];
    let declared_modes: Vec<QcDeclaredMode> = mode_ids
        .iter()
        .map(|m| QcDeclaredMode {
            mode_id: m.clone(),
            label: m.clone(),
            contrast_floor_bps: 450,
            surface_token: Some("--bg-surface".to_string()),
            text_token: Some("--text-primary".to_string()),
            provenance: "CONFIRMED".to_string(),
        })
        .collect();

    let base_contract = SpecCompiledQcContract {
        declared_modes,
        asset_variant_matrix: BTreeMap::new(),
        semantic_token_contract: QcSemanticTokenContract {
            allowed_css_vars: vec!["--bg-surface".to_string(), "--text-primary".to_string()],
            forbid_tailwind: false,
            forbid_raw_hex: true,
            min_contrast_bps: 450,
            typography_fonts: Vec::new(),
            icon_library: None,
            provenance: "CONFIRMED".to_string(),
        },
        locked_receipts: Vec::new(),
        required_view_states: vec![
            "DEFAULT".to_string(),
            "LOADING".to_string(),
            "EMPTY".to_string(),
            "ERROR".to_string(),
        ],
        required_data_fields: Vec::new(),
        interaction_contract: Default::default(),
        active_waivers: Vec::new(),
        active_waivers_sha256: compute_active_waivers_sha256(&[]),
        rules: vec![
            QcCompiledRuleMeta {
                rule_code: "R31".to_string(),
                source_spec_key: "02_BRAND_IDENTITY.md".to_string(),
                provenance_status: "CONFIRMED".to_string(),
                effective_severity: "BLOCKER".to_string(),
            },
            QcCompiledRuleMeta {
                rule_code: "R32".to_string(),
                source_spec_key: "04_DESIGN_TOKENS.md".to_string(),
                provenance_status: "CONFIRMED".to_string(),
                effective_severity: "BLOCKER".to_string(),
            },
        ],
        screen_patch_sha256: Some(html_sha.clone()),
        deliverable_kind: None,
        capsule_id: None,
        promoted_patterns: Vec::new(),
    };

    let (issues_no_waiver, verdicts_no_waiver) =
        evaluate_layer2_spec_compiled_rules(html, "dashboard-home", &base_contract, 1440);
    assert!(issues_no_waiver
        .iter()
        .any(|i| i.rule_id.starts_with("R32")));
    assert_eq!(
        verdicts_no_waiver
            .iter()
            .filter(|v| v.rule_code == "R32" && v.status == DynamicRuleStatus::Blocker)
            .count(),
        4,
        "R32 must dynamically iterate across all 4 custom declared display modes"
    );

    // Attach ACTIVE waiver for R32 on ff-inline-style with matching patch_sha256 -> PASS_WITH_USER_WAIVER!
    let waiver_engine = ActiveDesignWaiver {
        id: "waiver-17-3".to_string(),
        screen_id: "dashboard-home".to_string(),
        element_ff_id: "ff-inline-style".to_string(),
        exempted_rule_codes: vec!["R32".to_string()],
        conflict_summary: "Intentional campaign magenta CTA accent".to_string(),
        user_note: "Approved by brand lead".to_string(),
        patch_sha256: html_sha.clone(),
        snapshot_id: Some("snap-17-3".to_string()),
        status: "ACTIVE".to_string(),
    };
    let mut waived_contract = base_contract.clone();
    waived_contract.active_waivers = vec![QcActiveDesignWaiver {
        id: waiver_engine.id.clone(),
        screen_id: waiver_engine.screen_id.clone(),
        element_ff_id: waiver_engine.element_ff_id.clone(),
        exempted_rule_codes: waiver_engine.exempted_rule_codes.clone(),
        conflict_summary: waiver_engine.conflict_summary.clone(),
        user_note: waiver_engine.user_note.clone(),
        patch_sha256: html_sha,
        snapshot_id: waiver_engine.snapshot_id.clone(),
        status: "ACTIVE".to_string(),
    }];
    waived_contract.active_waivers_sha256 = compute_active_waivers_sha256(&[waiver_engine]);

    let (issues_waived, verdicts_waived) =
        evaluate_layer2_spec_compiled_rules(html, "dashboard-home", &waived_contract, 1440);
    assert!(!issues_waived.iter().any(|i| i.rule_id.starts_with("R32")));
    assert_eq!(
        verdicts_waived
            .iter()
            .filter(|v| v.rule_code == "R32" && v.status == DynamicRuleStatus::PassWithUserWaiver)
            .count(),
        4
    );
    assert_eq!(QcVerdict::PassWithUserWaiver.as_db_str(), "PASS");

    // 3. Cache invalidation proof: identical HTML bytes produce DIFFERENT layout_sha1 when waiver mutates
    let c_before =
        build_waiver_aware_constraints_json("{}", &mode_ids, &base_contract.active_waivers_sha256);
    let c_after = build_waiver_aware_constraints_json(
        "{}",
        &mode_ids,
        &waived_contract.active_waivers_sha256,
    );
    let sha_before = compute_layout_sha1(html, &c_before, &[1440], "default");
    let sha_after = compute_layout_sha1(html, &c_after, &[1440], "default");
    assert_ne!(
        sha_before, sha_after,
        "waiver mutation must bust cached QC layout_sha1 even for identical HTML"
    );
}

#[test]
fn tc_17_3_05_v43_partial_unique_waiver_index_and_atomic_revert_compensation() {
    let (dir, registry, _state, project_id, _tok) = setup_test_daemon();
    let tenant_id = "tenant-story-17-3";
    let now_ms = chrono::Utc::now().timestamp_millis();
    let patch_sha = "b".repeat(64);
    let snap_uuid = Uuid::new_v4();
    let safety_uuid = Uuid::new_v4();
    let waiver_id = format!("waiver-{}", Uuid::new_v4().simple());
    let event_id = format!("revtx-{}", Uuid::new_v4().simple());
    let canon_root = dir.path().canonicalize().expect("canon");

    {
        let mut conn = registry.pool().connection().expect("conn");
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .expect("tx");
        tx.execute(
            "INSERT INTO design_exception_waivers (
                id, tenant_id, project_id, screen_id, element_ff_id,
                exempted_rule_codes_json, conflict_summary, user_note,
                patch_sha256, snapshot_id, status, created_by, created_at
             ) VALUES (?1, ?2, ?3, 'checkout', 'cta-pay', '[\"R33\"]', 'Accent', 'Approved', ?4, ?5, 'ACTIVE', 'human', ?6)",
            params![
                waiver_id,
                tenant_id,
                project_id.to_string(),
                patch_sha,
                snap_uuid.to_string(),
                now_ms
            ],
        )
        .expect("insert active waiver");

        // Duplicate ACTIVE waiver for same (tenant, project, screen, element, patch_sha) MUST fail UNIQUE
        let dup_res = tx.execute(
            "INSERT INTO design_exception_waivers (
                id, tenant_id, project_id, screen_id, element_ff_id,
                exempted_rule_codes_json, conflict_summary, user_note,
                patch_sha256, snapshot_id, status, created_by, created_at
             ) VALUES (?1, ?2, ?3, 'checkout', 'cta-pay', '[\"R33\"]', 'Dup', 'Dup', ?4, ?5, 'ACTIVE', 'human', ?6)",
            params![
                format!("waiver-dup-{}", Uuid::new_v4().simple()),
                tenant_id,
                project_id.to_string(),
                patch_sha,
                snap_uuid.to_string(),
                now_ms
            ],
        );
        assert!(
            dup_res.is_err(),
            "duplicate ACTIVE waiver must be blocked by partial unique index"
        );

        // Seed compiled_spec_constraints using exact V43 columns so compensation invalidation can be verified
        tx.execute(
            "INSERT INTO compiled_spec_constraints (
                id, tenant_id, project_id, rule_code, source_spec_key, source_spec_sha256,
                provenance_status, effective_severity, compiled_contract_json, compiled_at
             ) VALUES (?1, ?2, ?3, 'R33', '04_DESIGN_TOKENS.md', 'oldsha', 'CONFIRMED', 'BLOCKER', '{}', ?4)",
            params![Uuid::new_v4().to_string(), tenant_id, project_id.to_string(), now_ms],
        )
        .expect("seed compiled constraint");

        // Simulate revert having marked waiver REVOKED_BY_REVERT before disk-swap failed
        tx.execute(
            "UPDATE design_exception_waivers SET status = 'REVOKED_BY_REVERT' WHERE id = ?1",
            params![waiver_id],
        )
        .expect("revoke waiver");

        // Re-approving exact same (screen, element, patch_sha) after REVOKED_BY_REVERT MUST SUCCEED
        let reapprove_id = format!("waiver-re-{}", Uuid::new_v4().simple());
        tx.execute(
            "INSERT INTO design_exception_waivers (
                id, tenant_id, project_id, screen_id, element_ff_id,
                exempted_rule_codes_json, conflict_summary, user_note,
                patch_sha256, snapshot_id, status, created_by, created_at
             ) VALUES (?1, ?2, ?3, 'checkout', 'cta-pay', '[\"R33\"]', 'Re-approved', 'Re-approved', ?4, ?5, 'ACTIVE', 'human', ?6)",
            params![
                reapprove_id,
                tenant_id,
                project_id.to_string(),
                patch_sha,
                snap_uuid.to_string(),
                now_ms + 1
            ],
        )
        .expect("partial unique index allows re-approval after REVOKED_BY_REVERT");

        // Remove re-approved row so we can verify failed disk-swap compensation restores original waiver_id -> ACTIVE
        tx.execute(
            "DELETE FROM design_exception_waivers WHERE id = ?1",
            params![reapprove_id],
        )
        .expect("cleanup reapprove");

        tx.commit().expect("commit");

        // Direct compensation helper restores waiver -> ACTIVE and invalidates compiled_spec_constraints
        let _resp = compensate_failed_revert_swap(
            &mut conn,
            &canon_root,
            tenant_id,
            project_id,
            &event_id,
            snap_uuid,
            safety_uuid,
            &[],
            &[],
            "deadbeef",
            std::slice::from_ref(&waiver_id),
        );

        // Boot-time reconciler executes cleanly with zero panics
        reconcile_incomplete_revert_journals(&mut conn, &canon_root, project_id, tenant_id)
            .expect("reconcile_incomplete_revert_journals");
    }

    let conn = registry.pool().connection().expect("conn");
    let restored_status: String = conn
        .query_row(
            "SELECT status FROM design_exception_waivers WHERE id = ?1",
            params![waiver_id],
            |r| r.get(0),
        )
        .expect("waiver status");
    assert_eq!(restored_status, "ACTIVE");

    let invalidated_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM compiled_spec_constraints WHERE project_id = ?1",
            params![project_id.to_string()],
            |r| r.get(0),
        )
        .expect("compiled count");
    assert_eq!(invalidated_count, 0);
}

#[test]
fn tc_17_3_06_dynamic_oklch_brand_studio_spec_driven_n_modes() {
    let seed = SpecBrandSeed {
        project_name: "Aether Bio".to_string(),
        confirmed_accent_hex: Some("#1D4ED8".to_string()),
        confirmed_surface_hex: Some("#F8FAFC".to_string()),
        mode_token_overrides: BTreeMap::new(),
        font_heading: Some("Plus Jakarta Sans".to_string()),
        font_body: Some("Inter".to_string()),
        font_mono: Some("JetBrains Mono".to_string()),
    };
    let modes = vec![
        "warm".to_string(),
        "dim".to_string(),
        "night".to_string(),
        "low-chroma".to_string(),
    ];
    let proposals = generate_spec_driven_brand_proposals(&seed, &[], &modes, "en")
        .expect("generate_spec_driven_brand_proposals");
    assert_eq!(proposals.len(), 3);
    for p in &proposals {
        assert_eq!(p.theme_modes.len(), 4);
        for mode_id in &modes {
            let mode = p
                .theme_modes
                .iter()
                .find(|m| m.mode_id == *mode_id)
                .unwrap_or_else(|| panic!("missing mode {mode_id}"));
            assert!(
                mode.wcag_aa_verified,
                "mode {mode_id} must satisfy OKLCH WCAG AA contrast"
            );
            let bg = mode.tokens.get("--bg-surface").expect("--bg-surface");
            let fg = mode.tokens.get("--text-primary").expect("--text-primary");
            let ratio = html_forge::oklch::contrast_ratio_hex(fg, bg).expect("contrast ratio");
            assert!(
                ratio >= 4.5,
                "mode {mode_id} text/surface contrast {ratio:.2} must satisfy WCAG AA >= 4.5"
            );
        }
    }
}

async fn send_authed_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    session_token: &str,
    body: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    let raw = body
        .map(|v| serde_json::to_vec(&v).expect("serialize"))
        .unwrap_or_default();
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", session_token);
    if !raw.is_empty() {
        builder = builder.header("content-type", "application/json");
    }
    let resp = app
        .clone()
        .oneshot(builder.body(Body::from(raw)).expect("request"))
        .await
        .expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let json_val = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    (status, json_val)
}

#[tokio::test]
async fn tc_17_3_07_codex_f01_qc_run_auto_loads_v43_contract_when_constraints_json_omitted() {
    let (dir, _registry, state, project_id, session_token) = setup_test_daemon();

    // Seed canonical 02_BRAND_IDENTITY.md & 04_DESIGN_TOKENS.md with CONFIRMED forbid_raw_hex
    atomic_write_spec_file(
        dir.path(),
        CanonicalSpecKey::BRAND_IDENTITY,
        Uuid::new_v4(),
        b"# 02 Brand Identity\n- [CONFIRMED] **Theme Modes:** warm\n",
    )
    .expect("write 02");
    atomic_write_spec_file(
        dir.path(),
        CanonicalSpecKey::DESIGN_TOKENS,
        Uuid::new_v4(),
        b"# 04 Design Tokens\n- [CONFIRMED] forbid_raw_hex\n## Mode `warm` [CONFIRMED]\n- `--bg-surface`: `#FDFBF7`\n- `--text-primary`: `#1F1D1A`\n",
    )
    .expect("write 04");

    let app = build_router(state);
    // Deliberately OMIT `constraintsJson` from POST /api/v1/qc/run!
    let (status, resp) = send_authed_json(
        &app,
        "POST",
        "/api/v1/qc/run",
        &session_token,
        Some(serde_json::json!({
            "projectId": project_id.to_string(),
            "targetKind": "APP_SCREEN",
            "targetId": "screen-omit-constraints",
            "html": "<main data-view-state=\"DEFAULT\"><div style=\"color:#FF00AA\">Raw Hex Leak</div></main>",
            "viewports": [1440],
            "forceNoBrowser": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "resp={resp}");
    let issues = resp["data"]["issues"].as_array().expect("issues array");
    assert!(
        issues
            .iter()
            .any(|i| i["ruleId"] == serde_json::json!("R32_SEMANTIC_TOKEN_AND_MODE_CONTRAST")),
        "omitting constraintsJson MUST NOT bypass server-compiled Layer-2 R32: {resp}"
    );
    let verdicts = resp["data"]["dynamicRuleVerdicts"]
        .as_array()
        .expect("dynamicRuleVerdicts array");
    assert!(
        verdicts
            .iter()
            .any(|v| v["ruleCode"] == serde_json::json!("R32")
                && v["status"] == serde_json::json!("BLOCKER")),
        "dynamicRuleVerdicts must report R32 BLOCKER: {resp}"
    );
}

#[test]
fn tc_17_3_08_codex_f02_strict_r36_requires_all_view_states_and_data_fields() {
    let contract = SpecCompiledQcContract {
        required_view_states: vec![
            "DEFAULT".to_string(),
            "LOADING".to_string(),
            "EMPTY".to_string(),
            "ERROR".to_string(),
        ],
        required_data_fields: vec!["invoiceTotal".to_string(), "customerEmail".to_string()],
        rules: vec![QcCompiledRuleMeta {
            rule_code: "R36".to_string(),
            source_spec_key: "06_DATA_CONTRACT.md".to_string(),
            provenance_status: "CONFIRMED".to_string(),
            effective_severity: "BLOCKER".to_string(),
        }],
        ..Default::default()
    };

    // 1. Generic data-ff-id alone MUST NOT satisfy R36
    let (issues_generic, verdicts_generic) = evaluate_layer2_spec_compiled_rules(
        "<main data-ff-id=\"stage-root\"><p>Hello</p></main>",
        "billing",
        &contract,
        1440,
    );
    let r36_generic = issues_generic
        .iter()
        .find(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY")
        .expect("R36 must fail on generic data-ff-id");
    assert!(r36_generic.message.contains("DEFAULT"));
    assert!(r36_generic.message.contains("LOADING"));
    assert!(r36_generic.message.contains("EMPTY"));
    assert!(r36_generic.message.contains("ERROR"));
    assert!(r36_generic.message.contains("invoiceTotal"));
    assert!(r36_generic.message.contains("customerEmail"));
    assert!(verdicts_generic
        .iter()
        .any(|v| v.rule_code == "R36" && v.status == DynamicRuleStatus::Blocker));

    // 2. Only 1 of 4 states present MUST FAIL R36 listing missing 3 states
    let (issues_partial_state, _) = evaluate_layer2_spec_compiled_rules(
        "<main data-view-state=\"DEFAULT\"><span data-field=\"invoiceTotal\">$10</span><input name=\"customerEmail\" /></main>",
        "billing",
        &contract,
        1440,
    );
    let r36_partial = issues_partial_state
        .iter()
        .find(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY")
        .expect("R36 must fail when 3 of 4 states are missing");
    assert!(!r36_partial.message.contains("DEFAULT"));
    assert!(r36_partial.message.contains("LOADING"));
    assert!(r36_partial.message.contains("EMPTY"));
    assert!(r36_partial.message.contains("ERROR"));

    // 3. All 4 states present but 1 required data-contract field missing MUST FAIL R36
    let (issues_missing_field, _) = evaluate_layer2_spec_compiled_rules(
        "<main data-view-state=\"DEFAULT\" data-loading=\"true\"><template data-substate=\"EMPTY\"></template><template data-state=\"ERROR\"></template><span data-bind=\"invoiceTotal\">$10</span></main>",
        "billing",
        &contract,
        1440,
    );
    let r36_field = issues_missing_field
        .iter()
        .find(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY")
        .expect("R36 must fail when required data field is missing");
    assert!(r36_field.message.contains("customerEmail"));
    assert!(!r36_field.message.contains("invoiceTotal"));

    // 4. All 4 states AND all required data fields present MUST PASS R36
    let (issues_ok, verdicts_ok) = evaluate_layer2_spec_compiled_rules(
        "<main data-view-state=\"DEFAULT\"><div role=\"status\">Loading</div><section data-substate=\"EMPTY\"></section><section data-state=\"ERROR\"></section><span data-field=\"invoiceTotal\">{{invoiceTotal}}</span><input name=\"customerEmail\" /></main>",
        "billing",
        &contract,
        1440,
    );
    assert!(!issues_ok
        .iter()
        .any(|i| i.rule_id == "R36_VIEW_STATE_AND_DATA_CONTRACT_PARITY"));
    assert!(verdicts_ok
        .iter()
        .any(|v| v.rule_code == "R36" && v.status == DynamicRuleStatus::Pass));
}

#[tokio::test]
async fn tc_17_3_09_codex_f03_pass_with_user_waiver_persists_and_survives_cached_reads() {
    let (dir, registry, state, project_id, session_token) = setup_test_daemon();

    atomic_write_spec_file(
        dir.path(),
        CanonicalSpecKey::BRAND_IDENTITY,
        Uuid::new_v4(),
        b"# 02 Brand Identity\n- [CONFIRMED] **Theme Modes:** warm\n",
    )
    .expect("write 02");
    atomic_write_spec_file(
        dir.path(),
        CanonicalSpecKey::DESIGN_TOKENS,
        Uuid::new_v4(),
        b"# 04 Design Tokens\n- [CONFIRMED] forbid_raw_hex\n## Mode `warm` [CONFIRMED]\n- `--bg-surface`: `#FDFBF7`\n- `--text-primary`: `#1F1D1A`\n",
    )
    .expect("write 04");

    let app = build_router(state);

    // 1. Ingest a clean SVG logo for mode `warm` so R31 passes
    let svg_b64 = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        b"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><rect x=\"2\" y=\"2\" width=\"20\" height=\"20\" fill=\"#1D4ED8\"/></svg>",
    );
    let (st_ingest, ingest_resp) = send_authed_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/assets/ingest"),
        &session_token,
        Some(serde_json::json!({
            "assetSlot": "logo-primary",
            "displayModeId": "warm",
            "filename": "brand-warm.svg",
            "contentBase64": svg_b64,
            "declaredModes": ["warm"]
        })),
    )
    .await;
    assert_eq!(st_ingest, StatusCode::CREATED, "ingest={ingest_resp}");
    assert!(ingest_resp["data"]["declaredModeDetails"].is_array());
    assert!(ingest_resp["data"]["syncedSpecKeys"].is_array());

    // 2. Compile via POST /api/v1/constraints/compile-from-spec with Vec<String> declaredModes + forceRecompile
    let (st_comp, comp_resp) = send_authed_json(
        &app,
        "POST",
        "/api/v1/constraints/compile-from-spec",
        &session_token,
        Some(serde_json::json!({
            "projectId": project_id.to_string(),
            "declaredModes": ["warm"],
            "forceRecompile": true
        })),
    )
    .await;
    assert_eq!(st_comp, StatusCode::OK, "compile={comp_resp}");
    assert_eq!(
        comp_resp["data"]["projectId"],
        serde_json::json!(project_id.to_string())
    );
    assert!(comp_resp["data"]["compiledRules"].is_array());
    assert!(comp_resp["data"]["compiledAt"].as_i64().unwrap_or(0) > 0);

    // 3. Create ACTIVE waiver for R32 on ff-inline-style matching screen HTML SHA-256
    let html = "<main data-view-state=\"DEFAULT\" data-loading=\"1\" data-substate=\"EMPTY\" data-state=\"ERROR\"><div data-ff-id=\"ff-hero\" style=\"color:#FF00FF\">Bespoke Accent</div></main>";
    let html_sha = html_forge::compute_sha256_hex(html.as_bytes());
    let (st_w, w_resp) = send_authed_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/waivers"),
        &session_token,
        Some(serde_json::json!({
            "screenId": "screen-waived",
            "elementFfId": "ff-inline-style",
            "exemptedRuleCodes": ["R32"],
            "conflictSummary": "Approved campaign magenta",
            "userNote": "Brand director sign-off",
            "patchSha256": html_sha
        })),
    )
    .await;
    assert_eq!(st_w, StatusCode::CREATED, "waiver={w_resp}");

    // 4. First run (fresh) + second run (cached) with omitted constraintsJson
    let qc_payload = serde_json::json!({
        "projectId": project_id.to_string(),
        "targetKind": "APP_SCREEN",
        "targetId": "screen-waived",
        "html": html,
        "viewports": [1440],
        "geometryNodes": [{
            "ffId": "ff-hero",
            "tag": "div",
            "bbox": { "x": 0.0, "y": 0.0, "width": 320.0, "height": 80.0 },
            "scrollWidth": 320.0,
            "clientWidth": 320.0,
            "scrollHeight": 80.0,
            "clientHeight": 80.0,
            "fgHex": "#111827",
            "bgHex": "#FFFFFF"
        }],
        "forceNoBrowser": false
    });
    let (st1, res1) = send_authed_json(
        &app,
        "POST",
        "/api/v1/qc/run",
        &session_token,
        Some(qc_payload.clone()),
    )
    .await;
    assert_eq!(st1, StatusCode::OK, "res1={res1}");
    assert_eq!(res1["data"]["cacheHit"], serde_json::json!(false));
    assert_eq!(res1["data"]["waivedRuleCount"], serde_json::json!(1));
    assert!(res1["data"]["dynamicRuleVerdicts"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["ruleCode"] == serde_json::json!("R32")
            && v["status"] == serde_json::json!("PASS_WITH_USER_WAIVER")));

    let (st2, res2) = send_authed_json(
        &app,
        "POST",
        "/api/v1/qc/run",
        &session_token,
        Some(qc_payload.clone()),
    )
    .await;
    assert_eq!(st2, StatusCode::OK, "res2={res2}");
    assert_eq!(res2["data"]["cacheHit"], serde_json::json!(true));
    assert_eq!(res2["data"]["waivedRuleCount"], serde_json::json!(1));
    assert_eq!(res2["data"]["verdict"], res1["data"]["verdict"]);
    assert_eq!(
        res2["data"]["effectiveVerdict"],
        res1["data"]["effectiveVerdict"]
    );
    assert_eq!(
        res2["data"]["dynamicRuleVerdicts"],
        res1["data"]["dynamicRuleVerdicts"]
    );

    // Verify DB row in qc_gate_runs satisfies V26 CHECK constraint while persisting metrics_json
    let run_id = res1["data"]["qcRunId"].as_str().unwrap().to_string();
    {
        let conn = registry.pool().connection().expect("conn");
        let (db_verdict, metrics_raw): (String, String) = conn
            .query_row(
                "SELECT verdict, metrics_json FROM qc_gate_runs WHERE id = ?1",
                params![run_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("query qc_gate_runs");
        assert!(matches!(
            db_verdict.as_str(),
            "PASS" | "FAIL" | "UNVERIFIED_NO_BROWSER"
        ));
        let metrics_val: serde_json::Value =
            serde_json::from_str(&metrics_raw).expect("parse metrics_json");
        assert_eq!(metrics_val["waivedRuleCount"], serde_json::json!(1));

        // Force DB verdict='PASS' + effectiveVerdict='PASS_WITH_USER_WAIVER' to deterministically verify
        // cached read restores PASS_WITH_USER_WAIVER even in headless environments without local Chrome!
        let updated_metrics = serde_json::json!({
            "effectiveVerdict": "PASS_WITH_USER_WAIVER",
            "waivedRuleCount": 1,
            "dynamicRuleVerdicts": metrics_val["dynamicRuleVerdicts"],
        })
        .to_string();
        conn.execute(
            "UPDATE qc_gate_runs SET verdict = 'PASS', p0_count = 0, metrics_json = ?1 WHERE id = ?2",
            params![updated_metrics, run_id],
        )
        .expect("update qc_gate_runs");
    }

    let (st3, res3) = send_authed_json(
        &app,
        "POST",
        "/api/v1/qc/run",
        &session_token,
        Some(qc_payload),
    )
    .await;
    assert_eq!(st3, StatusCode::OK, "res3={res3}");
    assert_eq!(res3["data"]["cacheHit"], serde_json::json!(true));
    assert_eq!(
        res3["data"]["verdict"],
        serde_json::json!("PASS_WITH_USER_WAIVER")
    );
    assert_eq!(
        res3["data"]["effectiveVerdict"],
        serde_json::json!("PASS_WITH_USER_WAIVER")
    );
    assert_eq!(res3["data"]["waivedRuleCount"], serde_json::json!(1));
}

#[test]
fn tc_17_3_10_p0_2_svg_strict_xml_sanitizer_blocks_xss_and_entity_bypass() {
    let xss_payloads = [
        r#"<svg><rect x="1"/onload="alert(1)"/><a xlink:href="&#106;avascript:alert(1)"/></svg>"#,
        r#"<svg><script>alert(1)</script></svg>"#,
        r#"<svg><foreignObject><body><img src=x onerror=alert(1)></body></foreignObject></svg>"#,
        r#"<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>"#,
        r#"<svg><use href="https://evil.example/payload.svg#xss"/></svg>"#,
        r#"<svg><rect x="0" y="0" width="10" height="10" onload="alert(1)"/></svg>"#,
        r#"<svg><rect x="0" fill="url(https://evil.example/a)"/></svg>"#,
        r#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>"#,
    ];
    for payload in xss_payloads {
        let res = sanitize_svg_strict(payload);
        assert!(
            res.is_err(),
            "XSS SVG payload MUST be rejected by strict XML allowlist: {payload}"
        );
    }

    let clean_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><symbol id="mark"><path d="M2 2L22 22" stroke="#1D4ED8" stroke-width="2"/></symbol></defs><use href="#mark"/></svg>"##;
    let sanitized = sanitize_svg_strict(clean_svg).expect("clean brand SVG must pass");
    let sanitized_str = String::from_utf8(sanitized).expect("utf8");
    assert!(sanitized_str.contains("<svg"));
    assert!(sanitized_str.contains("href=\"#mark\""));
}

#[test]
fn tc_17_3_11_p0_3_cross_tenant_brand_inheritance_rejected_and_brand_keys_scoped() {
    let (dir, registry, _state, project_a, _tok) = setup_test_daemon();
    let now_ms = chrono::Utc::now().timestamp_millis();
    let project_b_other_tenant = Uuid::new_v4();
    let project_c_same_tenant = Uuid::new_v4();
    let ws_b = dir.path().join("proj-b");
    let ws_c = dir.path().join("proj-c");
    std::fs::create_dir_all(&ws_b).expect("mkdir b");
    std::fs::create_dir_all(&ws_c).expect("mkdir c");

    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, name, slug, workspace_root, status, created_at, updated_at)
             VALUES (?1, 'tenant-evil-other', 'Other Tenant Project', 'other-tenant-proj', ?2, 'active', ?3, ?3)",
            params![project_b_other_tenant.to_string(), ws_b.canonicalize().unwrap().display().to_string(), now_ms],
        )
        .expect("insert project B");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, name, slug, workspace_root, status, created_at, updated_at)
             VALUES (?1, 'tenant-story-17-3', 'Same Tenant Child', 'same-tenant-child', ?2, 'active', ?3, ?3)",
            params![project_c_same_tenant.to_string(), ws_c.canonicalize().unwrap().display().to_string(), now_ms],
        )
        .expect("insert project C");
    }

    // Synthesize upstream Project A specs
    let syn_a = synthesize_nine_specs(
        &registry,
        project_a,
        &SynthesizeSpecsRequest {
            product_brief: Some(
                "Enterprise healthcare clinical command center with verified multi-mode tokens and strict privacy."
                    .to_string(),
            ),
            seed_repo_path: None,
            inherit_brand_from_project_id: None,
            actor_id: Some("tester".to_string()),
        },
    )
    .expect("synthesize A");
    assert_eq!(syn_a.specs.len(), 9);

    // 1. Cross-tenant brand inheritance MUST be rejected (P0-3 IDOR protection)
    let cross_res = synthesize_nine_specs(
        &registry,
        project_b_other_tenant,
        &SynthesizeSpecsRequest {
            product_brief: Some(
                "Attacker project attempting cross-tenant brand inheritance from another tenant."
                    .to_string(),
            ),
            seed_repo_path: None,
            inherit_brand_from_project_id: Some(project_a),
            actor_id: Some("attacker".to_string()),
        },
    );
    assert!(
        cross_res.is_err(),
        "cross-tenant inheritBrandFromProjectId MUST be rejected"
    );

    // 2. Same-tenant brand inheritance inherits ONLY 02_BRAND_IDENTITY & 04_DESIGN_TOKENS (NEVER 03_UX_FLOW!)
    let same_res = synthesize_nine_specs(
        &registry,
        project_c_same_tenant,
        &SynthesizeSpecsRequest {
            product_brief: Some(
                "Secondary same-tenant portal inheriting official brand identity and design tokens cleanly."
                    .to_string(),
            ),
            seed_repo_path: None,
            inherit_brand_from_project_id: Some(project_a),
            actor_id: Some("designer".to_string()),
        },
    )
    .expect("same-tenant synthesize C");

    let brand_spec = same_res
        .specs
        .iter()
        .find(|s| s.spec_key == CanonicalSpecKey::BRAND_IDENTITY)
        .expect("02_BRAND_IDENTITY");
    let tokens_spec = same_res
        .specs
        .iter()
        .find(|s| s.spec_key == CanonicalSpecKey::DESIGN_TOKENS)
        .expect("04_DESIGN_TOKENS");
    let ux_flow_spec = same_res
        .specs
        .iter()
        .find(|s| s.spec_key == CanonicalSpecKey::UX_FLOW)
        .expect("03_UX_FLOW");

    assert_eq!(brand_spec.source_project_id, Some(project_a));
    assert_eq!(tokens_spec.source_project_id, Some(project_a));
    assert_eq!(
        ux_flow_spec.source_project_id, None,
        "03_UX_FLOW.md MUST NEVER be inherited as a brand spec"
    );
}
