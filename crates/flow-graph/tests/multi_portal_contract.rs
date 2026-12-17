// @story 05.5
use rusqlite::params;
use spec_registry::{SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use uuid::Uuid;

use flow_graph::{
    batch_update_positions, compute_canonical_draft_sha256, create_node, create_portal,
    create_transition, deploy_draft, get_snapshot_for_portal, list_nodes_for_portal,
    list_transitions_for_portal, BatchPositionItem, BatchUpdatePositionsInput, CreateFlowNodeInput,
    CreateFlowPortalInput, CreateFlowTransitionInput, DeployFlowDraftInput,
};

fn setup_project(tmp: &TempDir) -> (SqlitePool, String) {
    let db_path = tmp.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
    let project_id = Uuid::new_v4().to_string();
    let conn = pool.connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, product_brief, workspace_root, created_at, updated_at) \
         VALUES (?1, 'local-default', 'multi-portal', 'Multi Portal', 'Brief', '.', 1700000000000, 1700000000000)",
        params![project_id],
    )
    .expect("seed project");
    (pool, project_id)
}

#[test]
fn multi_portal_snapshot_isolation_and_overview_mode() {
    let tmp = TempDir::new().expect("tempdir");
    let (pool, project_id) = setup_project(&tmp);

    // Reject reserved 'all' portal key and foreign tenant
    let err_reserved = create_portal(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowPortalInput {
            portal_key: "all".into(),
            title: "All".into(),
            ..Default::default()
        },
    )
    .expect_err("reserved all must fail");
    assert_eq!(err_reserved.status, 400);

    let err_rls = create_portal(
        &pool,
        "foreign-tenant",
        &project_id,
        &CreateFlowPortalInput {
            portal_key: "customer-app".into(),
            title: "Customer App".into(),
            ..Default::default()
        },
    )
    .expect_err("cross-tenant must fail");
    assert_eq!(err_rls.status, 404);

    let p1 = create_portal(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowPortalInput {
            portal_key: "customer-app".into(),
            title: "Customer Mobile App".into(),
            ..Default::default()
        },
    )
    .expect("create customer portal");

    // Duplicate create_portal must fail with 409 PORTAL_ALREADY_EXISTS
    let dup = create_portal(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowPortalInput {
            portal_key: "customer-app".into(),
            title: "Customer Mobile App 2".into(),
            ..Default::default()
        },
    )
    .expect_err("duplicate portal must return 409");
    assert_eq!(dup.status, 409);

    let p2 = create_portal(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowPortalInput {
            portal_key: "admin-portal".into(),
            title: "Admin Web Portal".into(),
            ..Default::default()
        },
    )
    .expect("create admin portal");
    assert_ne!(p1.graph_id, p2.graph_id);

    // Shared `screenKey` across BOTH portals must succeed with zero cascade delete (V53 migration)
    let c_login = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: Some("customer-app".into()),
            portal_id: "core".into(),
            screen_key: "login".into(),
            title: "Customer Login".into(),
            route_path: "/login".into(),
            pos_x: 80.0,
            pos_y: 80.0,
            ..Default::default()
        },
    )
    .expect("customer login");

    let c_settings = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: Some("customer-app".into()),
            portal_id: "settings".into(),
            screen_key: "settings".into(),
            title: "Customer Settings".into(),
            route_path: "/settings".into(),
            pos_x: 360.0,
            pos_y: 80.0,
            ..Default::default()
        },
    )
    .expect("customer settings");

    create_transition(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowTransitionInput {
            portal_key: Some("customer-app".into()),
            source_node_id: c_login.id.clone(),
            target_node_id: c_settings.id.clone(),
            flow_type: "main".into(),
            trigger_event: "onClick".into(),
            ..Default::default()
        },
    )
    .expect("customer edge");

    let a_login = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: Some("admin-portal".into()),
            portal_id: "core".into(),
            screen_key: "login".into(),
            title: "Admin Login".into(),
            route_path: "/admin/login".into(),
            pos_x: 80.0,
            pos_y: 80.0,
            ..Default::default()
        },
    )
    .expect("admin login same screen_key");

    // Cross-portal edge must be rejected with 422 CROSS_PORTAL_EDGE
    let cross_edge_err = create_transition(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowTransitionInput {
            source_node_id: c_login.id.clone(),
            target_node_id: a_login.id.clone(),
            flow_type: "main".into(),
            trigger_event: "onClick".into(),
            ..Default::default()
        },
    )
    .expect_err("cross-portal transition must fail");
    assert_eq!(cross_edge_err.status, 422);

    // Mutating read-only 'all' overview must be rejected with 400
    let write_all_err = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: Some("all".into()),
            screen_key: "bad-node".into(),
            title: "Bad".into(),
            ..Default::default()
        },
    )
    .expect_err("write to 'all' must fail");
    assert_eq!(write_all_err.status, 400);

    // Non-default batch_update_positions & deploy_draft must target admin-portal cleanly without creating 'default'
    let batch_admin = batch_update_positions(
        &pool,
        "local-default",
        &project_id,
        &BatchUpdatePositionsInput {
            portal_key: Some("admin-portal".into()),
            positions: vec![BatchPositionItem {
                node_id: a_login.id.clone(),
                pos_x: 120.0,
                pos_y: 140.0,
                expected_layout_version: 1,
            }],
            ..Default::default()
        },
    )
    .expect("batch admin positions");
    assert_eq!(batch_admin.nodes.len(), 1);
    assert_eq!(batch_admin.nodes[0].id, a_login.id);

    let snap_admin_before =
        get_snapshot_for_portal(&pool, "local-default", &project_id, Some("admin-portal"))
            .expect("admin snap before");
    let a_settings_id = Uuid::new_v4().to_string();
    let snap_admin_after = deploy_draft(
        &pool,
        "local-default",
        &project_id,
        &DeployFlowDraftInput {
            draft_id: Uuid::new_v4().to_string(),
            portal_key: Some("admin-portal".into()),
            expected_graph_version: snap_admin_before.graph_version,
            created_nodes: vec![CreateFlowNodeInput {
                id: Some(a_settings_id.clone()),
                portal_key: Some("admin-portal".into()),
                portal_id: "settings".into(),
                screen_key: "settings".into(),
                title: "Admin Settings".into(),
                route_path: "/admin/settings".into(),
                pos_x: 420.0,
                pos_y: 140.0,
                ..Default::default()
            }],
            created_transitions: vec![CreateFlowTransitionInput {
                portal_key: Some("admin-portal".into()),
                source_node_id: a_login.id.clone(),
                target_node_id: a_settings_id.clone(),
                flow_type: "main".into(),
                trigger_event: "onClick".into(),
                ..Default::default()
            }],
            ..Default::default()
        },
    )
    .expect("deploy draft on admin-portal");
    assert_eq!(snap_admin_after.portal_key, "admin-portal");
    assert_eq!(snap_admin_after.nodes.len(), 2);
    assert_eq!(snap_admin_after.transitions.len(), 1);
    // Customer portal remains completely intact + no phantom 'default' portal created
    let snap_cust =
        get_snapshot_for_portal(&pool, "local-default", &project_id, Some("customer-app"))
            .expect("cust snap");
    assert_eq!(snap_cust.nodes.len(), 2);
    assert_eq!(snap_cust.transitions.len(), 1);
    assert_eq!(snap_cust.available_portals.len(), 2);

    // Overview partitions nodes by portal_group prefix `[portal_key]`
    let snap_all = get_snapshot_for_portal(&pool, "local-default", &project_id, Some("all"))
        .expect("all snap");
    assert_eq!(snap_all.portal_key, "all");
    assert_eq!(snap_all.nodes.len(), 4);
    assert!(snap_all
        .nodes
        .iter()
        .any(|n| n.portal_group.as_deref() == Some("[customer-app] settings")));
    assert!(snap_all
        .nodes
        .iter()
        .any(|n| n.portal_group.as_deref() == Some("[admin-portal] settings")));

    // F9: list_nodes_for_portal & list_transitions_for_portal strictly isolate per-portal entities
    let cust_nodes =
        list_nodes_for_portal(&pool, "local-default", &project_id, Some("customer-app"))
            .expect("list customer nodes");
    let admin_nodes =
        list_nodes_for_portal(&pool, "local-default", &project_id, Some("admin-portal"))
            .expect("list admin nodes");
    assert_eq!(cust_nodes.len(), 2);
    assert_eq!(admin_nodes.len(), 2);
    assert!(cust_nodes.iter().all(|n| n.title.starts_with("Customer")));
    assert!(admin_nodes.iter().all(|n| n.title.starts_with("Admin")));

    let cust_edges =
        list_transitions_for_portal(&pool, "local-default", &project_id, Some("customer-app"))
            .expect("list customer edges");
    let admin_edges =
        list_transitions_for_portal(&pool, "local-default", &project_id, Some("admin-portal"))
            .expect("list admin edges");
    assert_eq!(cust_edges.len(), 1);
    assert_eq!(admin_edges.len(), 1);
    assert_eq!(cust_edges[0].source_node_id, c_login.id);
    assert_eq!(admin_edges[0].source_node_id, a_login.id);

    // F4: canonical SHA differentiates item-level portalKey, and deploy_draft rejects cross-portal createdNodes
    let draft_a = DeployFlowDraftInput {
        draft_id: Uuid::new_v4().to_string(),
        portal_key: Some("admin-portal".into()),
        expected_graph_version: snap_admin_after.graph_version,
        created_nodes: vec![CreateFlowNodeInput {
            portal_key: Some("customer-app".into()),
            portal_id: "core".into(),
            screen_key: "mismatch-screen".into(),
            title: "Mismatch".into(),
            ..Default::default()
        }],
        ..Default::default()
    };
    let mut draft_b = draft_a.clone();
    draft_b.created_nodes[0].portal_key = Some("admin-portal".into());
    assert_ne!(
        compute_canonical_draft_sha256(&draft_a).expect("sha a"),
        compute_canonical_draft_sha256(&draft_b).expect("sha b"),
        "canonical draft SHA must differentiate item-level portalKey"
    );

    let cross_node_err = deploy_draft(&pool, "local-default", &project_id, &draft_a)
        .expect_err("deploy_draft must reject createdNodes with foreign portalKey");
    assert_eq!(cross_node_err.status, 422);
    assert_eq!(cross_node_err.code, "CROSS_PORTAL_NODE");

    // Round 3 Finding #5 & #8: omitted portalKey on multi-portal project returns 400 PORTAL_KEY_REQUIRED; typo portal returns 404
    let missing_pk_err = deploy_draft(
        &pool,
        "local-default",
        &project_id,
        &DeployFlowDraftInput {
            draft_id: Uuid::new_v4().to_string(),
            portal_key: None,
            expected_graph_version: 1,
            ..Default::default()
        },
    )
    .expect_err("omitted portalKey on multi-portal deploy_draft must fail");
    assert_eq!(missing_pk_err.status, 400);
    assert_eq!(missing_pk_err.code, "PORTAL_KEY_REQUIRED");

    let typo_pk_err = deploy_draft(
        &pool,
        "local-default",
        &project_id,
        &DeployFlowDraftInput {
            draft_id: Uuid::new_v4().to_string(),
            portal_key: Some("typo-phantom-portal".into()),
            expected_graph_version: 1,
            ..Default::default()
        },
    )
    .expect_err("nonexistent non-default portalKey must fail with 404 instead of auto-creating");
    assert_eq!(typo_pk_err.status, 404);

    // Round 3 Finding #1: synthesizer scoped to admin-portal preserves customer-app's login/settings nodes
    let synth_req = flow_graph::synthesizer::FlowSynthesizeRequest {
        project_id: project_id.clone(),
        brief_summary: "Admin governance & login audit portal".into(),
        max_default_cluster_nodes: 4,
        include_fmea_branches: true,
        screens: vec![flow_graph::synthesizer::ScreenSeedInput {
            screen_key: "login".into(),
            title: "Admin SSO Gate".into(),
            route_path: Some("/admin/sso".into()),
            persona_dimension: None,
            fmea_failure_mode: None,
            severity_band: None,
        }],
        candidate_edges: Vec::new(),
        target_personas: Vec::new(),
        spec_provenance_gaps: Vec::new(),
        local_only: true,
    };
    flow_graph::synthesizer::synthesize_and_persist_flow_for_portal(
        &pool,
        "local-default",
        Some("admin-portal"),
        &synth_req,
        domain::decision::ConfidenceKind::DeterministicFallback,
    )
    .expect("synthesize into admin-portal");
    let cust_after_synth =
        get_snapshot_for_portal(&pool, "local-default", &project_id, Some("customer-app"))
            .expect("cust intact");
    assert_eq!(cust_after_synth.nodes.len(), 2);
    assert!(cust_after_synth
        .nodes
        .iter()
        .any(|n| n.title == "Customer Login"));
    assert_eq!(cust_after_synth.transitions.len(), 1);

    // Round 4 F-01 & F-06b: synthesize on a second portal (with include_fmea_branches: true) succeeds without PK collision and isolates substates
    let cust_synth_req = flow_graph::synthesizer::FlowSynthesizeRequest {
        project_id: project_id.clone(),
        brief_summary: "Customer checkout & login portal".into(),
        max_default_cluster_nodes: 4,
        include_fmea_branches: true,
        screens: vec![flow_graph::synthesizer::ScreenSeedInput {
            screen_key: "login".into(),
            title: "Customer Sign In".into(),
            route_path: Some("/login".into()),
            persona_dimension: None,
            fmea_failure_mode: None,
            severity_band: None,
        }],
        candidate_edges: Vec::new(),
        target_personas: Vec::new(),
        spec_provenance_gaps: Vec::new(),
        local_only: true,
    };
    let cust_plan = flow_graph::synthesizer::synthesize_and_persist_flow_for_portal(
        &pool,
        "local-default",
        Some("customer-app"),
        &cust_synth_req,
        domain::decision::ConfidenceKind::DeterministicFallback,
    )
    .expect("synthesize into customer-app after admin-portal without PK collision");
    assert!(!cust_plan.nodes.is_empty());

    let admin_substates = flow_graph::synthesizer::list_flow_substates_for_portal(
        &pool,
        "local-default",
        &project_id,
        Some("admin-portal"),
        None,
    )
    .expect("admin substates");
    let cust_substates = flow_graph::synthesizer::list_flow_substates_for_portal(
        &pool,
        "local-default",
        &project_id,
        Some("customer-app"),
        None,
    )
    .expect("cust substates");
    let admin_sids: std::collections::HashSet<&str> =
        admin_substates.iter().map(|s| s.node_id.as_str()).collect();
    let cust_sids: std::collections::HashSet<&str> =
        cust_substates.iter().map(|s| s.node_id.as_str()).collect();
    assert!(!admin_sids.is_empty() && !cust_sids.is_empty());
    assert!(
        admin_sids.is_disjoint(&cust_sids),
        "substates must isolate nodeIds per portal"
    );

    // Round 4 F-06a: nonexistent non-default portalKey on synthesize returns 404 PORTAL_NOT_FOUND
    let synth_404 = flow_graph::synthesizer::synthesize_and_persist_flow_for_portal(
        &pool,
        "local-default",
        Some("phantom-portal"),
        &cust_synth_req,
        domain::decision::ConfidenceKind::DeterministicFallback,
    )
    .expect_err("nonexistent non-default portal must fail 404");
    assert_eq!(synth_404.status, 404);
    assert_eq!(synth_404.code, "PORTAL_NOT_FOUND");

    // Round 4 F-07: create_node requires portalKey on multi-portal project and fails 404 on phantom portalKey
    let cn_missing_err = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: None,
            portal_id: "core".into(),
            screen_key: "orphan".into(),
            title: "Orphan".into(),
            ..Default::default()
        },
    )
    .expect_err("create_node without portalKey on multi-portal must fail");
    assert_eq!(cn_missing_err.status, 400);
    assert_eq!(cn_missing_err.code, "PORTAL_KEY_REQUIRED");

    let cn_typo_err = create_node(
        &pool,
        "local-default",
        &project_id,
        &CreateFlowNodeInput {
            portal_key: Some("typo-portal".into()),
            portal_id: "core".into(),
            screen_key: "orphan".into(),
            title: "Orphan".into(),
            ..Default::default()
        },
    )
    .expect_err("create_node on phantom portal must fail 404");
    assert_eq!(cn_typo_err.status, 404);
    assert_eq!(cn_typo_err.code, "PORTAL_NOT_FOUND");
}
