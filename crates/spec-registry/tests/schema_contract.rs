// @story 01.2
// @cover AC-01, AC-02, AC-03, AC-04, AC-05
use rusqlite::Connection;
use spec_registry::{SqlitePool, SqliteWalConfig};
use std::collections::BTreeSet;
use tempfile::tempdir;

const EXPECTED_16_TABLES: &[&str] = &[
    "projects",
    "project_specs",
    "spec_revisions",
    "constraint_profiles",
    "constraint_rules",
    "flow_graphs",
    "flow_nodes",
    "flow_edges",
    "screen_artifacts",
    "presentation_decks",
    "deck_slides",
    "wording_slots",
    "skill_plugins",
    "model_tournaments",
    "bot_jobs",
    "gate_reports",
];

const EXPECTED_V2_TABLES: &[&str] = &[
    "spec_tombstones",
    "project_boundaries",
    "chat_sessions",
    "change_proposals",
    "version_snapshots",
    "project_workspace_files",
    "github_pull_requests",
    "recovery_commits",
];

fn get_table_columns(conn: &Connection, table: &str) -> BTreeSet<String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .expect("PRAGMA table_info failed");
    let cols = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .expect("query_map failed")
        .map(|r| r.expect("col name"))
        .collect();
    cols
}

fn get_foreign_keys(conn: &Connection, table: &str) -> Vec<(String, String, String)> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list({table})"))
        .expect("PRAGMA foreign_key_list failed");
    stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(2)?, // target table
            row.get::<_, String>(3)?, // from col
            row.get::<_, String>(6)?, // on_delete
        ))
    })
    .expect("fk query failed")
    .map(|r| r.expect("fk row"))
    .collect()
}

#[test]
fn schema_01_to_16_verifies_wal_pragmas_and_exact_16_table_ledger() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("cowok-design.db");
    let config = SqliteWalConfig::new(&db_path, dir.path());

    let pool = SqlitePool::open_wal(config).expect("open_wal must succeed");
    assert!(
        pool.migration_elapsed_ms() < 1500,
        "Cold-start V1..V47 migration should be fast, got {}ms",
        pool.migration_elapsed_ms()
    );

    let conn = pool.connection().expect("connection");

    // Verify all 4 mandatory PRAGMAs (AC-01)
    let journal_mode: String = conn
        .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
        .expect("journal_mode");
    assert_eq!(journal_mode.to_lowercase(), "wal");

    let synchronous: i64 = conn
        .query_row("PRAGMA synchronous;", [], |r| r.get(0))
        .expect("synchronous");
    assert_eq!(synchronous, 1, "PRAGMA synchronous = NORMAL must equal 1");

    let busy_timeout: i64 = conn
        .query_row("PRAGMA busy_timeout;", [], |r| r.get(0))
        .expect("busy_timeout");
    assert_eq!(busy_timeout, 5000);

    let foreign_keys: i64 = conn
        .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
        .expect("foreign_keys");
    assert_eq!(foreign_keys, 1);

    // Verify all 16 business tables + spec_write_intents infrastructure table exist
    for &table in EXPECTED_16_TABLES {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |r| r.get(0),
            )
            .expect("table count");
        assert_eq!(count, 1, "Missing mandatory table: {table}");
    }

    // Verify exact columns for projects, project_specs, spec_revisions
    let proj_cols = get_table_columns(&conn, "projects");
    for col in [
        "id",
        "slug",
        "name",
        "workspace_root",
        "product_brief",
        "inherit_brand_from_project_id",
        "status",
        "created_at",
        "updated_at",
    ] {
        assert!(proj_cols.contains(col), "projects missing column {col}");
    }

    let spec_cols = get_table_columns(&conn, "project_specs");
    for col in [
        "id",
        "project_id",
        "spec_key",
        "file_path",
        "status",
        "version",
        "content_sha256",
        "summary_digest",
        "provenance_summary_json",
        "source_project_id",
        "source_revision_sha256",
        "created_at",
        "updated_at",
    ] {
        assert!(
            spec_cols.contains(col),
            "project_specs missing column {col}"
        );
    }

    let rev_cols = get_table_columns(&conn, "spec_revisions");
    for col in [
        "id",
        "spec_id",
        "project_id",
        "spec_key",
        "revision_number",
        "operation_id",
        "previous_sha256",
        "content_hash",
        "actor_kind",
        "actor_id",
        "change_summary",
        "source_project_id",
        "source_revision_sha256",
        "created_at",
    ] {
        assert!(
            rev_cols.contains(col),
            "spec_revisions missing column {col}"
        );
    }

    // Verify foreign keys and ON DELETE behavior
    let proj_fks = get_foreign_keys(&conn, "projects");
    assert!(proj_fks
        .iter()
        .any(|(target, from, on_del)| target == "projects"
            && from == "inherit_brand_from_project_id"
            && on_del == "SET NULL"));

    let spec_fks = get_foreign_keys(&conn, "project_specs");
    assert!(spec_fks
        .iter()
        .any(|(target, from, on_del)| target == "projects"
            && from == "project_id"
            && on_del == "CASCADE"));
    assert!(spec_fks
        .iter()
        .any(|(target, from, on_del)| target == "projects"
            && from == "source_project_id"
            && on_del == "SET NULL"));

    let rev_fks = get_foreign_keys(&conn, "spec_revisions");
    assert!(rev_fks
        .iter()
        .any(|(target, from, on_del)| target == "project_specs"
            && from == "spec_id"
            && on_del == "CASCADE"));
    assert!(rev_fks
        .iter()
        .any(|(target, from, on_del)| target == "projects"
            && from == "project_id"
            && on_del == "CASCADE"));
}

#[test]
fn mig_01_concurrent_open_wal_is_idempotent() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("concurrent-wal.db");
    let root = dir.path().to_path_buf();

    let handles: Vec<_> = (0..4)
        .map(|_| {
            let db = db_path.clone();
            let r = root.clone();
            std::thread::spawn(move || {
                SqlitePool::open_wal(SqliteWalConfig::new(db, r)).expect("concurrent open_wal")
            })
        })
        .collect();

    for h in handles {
        let pool = h.join().expect("thread join");
        let conn = pool.connection().expect("conn");
        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'project_input_chunks_fts%'",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(
            table_count, 124,
            "17 V1 + 8 V2 + flow_draft_deployments + schema_migrations + 4 V4 + 8 V6 + 3 V8 + 1 V9 + 3 V10 + 3 V12 + 6 V16 + 1 V17 + 2 V18 + 2 V19 + 2 V20 + 1 V21 + 1 V22 + 3 V23 + 2 V24 + 3 V25 + 1 V26 + 2 V27 + 3 V28 + 6 V29 + 1 V30 + 3 V31 + 5 V32 + 1 V33 + 2 V34 + 2 V35 + 1 V36 + 2 V37 + 3 V39 + 1 V40 + 1 V41 + 2 V42 + 3 V43 + 3 V48 + 2 V49 + 1 V51 + 1 V54 + 3 V55 + 3 V57 = 124 tables (excluding FTS5 virtual/shadow tables)"
        );
    }
}

#[test]
fn it_mig_01_populated_v1_v2_upgrade_preserves_ids_and_screen_artifacts_fks() {
    let dir = tempdir().expect("tempdir");
    let cowok_dir = dir.path().join(".cowok-design");
    std::fs::create_dir_all(&cowok_dir).expect("mkdir .cowok-design");
    let db_path = cowok_dir.join("cowok-design.sqlite3");

    // Seed a real pre-V3 (V1 + V2) database WITHOUT projects.tenant_id and WITH screen_artifacts
    {
        let conn = Connection::open(&db_path).expect("open raw v1 db");
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
            .expect("pragmas");
        conn.execute_batch(spec_registry::pool::V1_MIGRATION_SQL)
            .expect("v1");
        conn.execute_batch(spec_registry::pool::V2_MIGRATION_SQL)
            .expect("v2");
        conn.execute(
            "INSERT INTO projects (id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES ('11111111-1111-4111-8111-111111111111', 'legacy-proj', 'Legacy Project', '/tmp/legacy', '', 'ACTIVE', 1000, 1000)",
            [],
        )
        .expect("insert project");
        conn.execute(
            "INSERT INTO flow_graphs (id, project_id, portal_key, title, updated_at)
             VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'default', 'Main Flow', 1000)",
            [],
        )
        .expect("insert graph");
        conn.execute(
            "INSERT INTO flow_nodes (id, graph_id, project_id, screen_key, title, route_path, fixture_ref, viewport_preset, updated_at)
             VALUES ('33333333-3333-4333-8333-333333333331', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'home', 'Home', '/home', 'Default', 'desktop-1440', 1000),
                    ('33333333-3333-4333-8333-333333333332', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'checkout', 'Checkout', '/checkout', 'Default', 'desktop-1440', 1000)",
            [],
        )
        .expect("insert nodes");
        conn.execute(
            "INSERT INTO flow_edges (id, graph_id, from_node_id, to_node_id, trigger_action, updated_at)
             VALUES ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332', 'submitOrder', 1000)",
            [],
        )
        .expect("insert edge");
        conn.execute(
            "INSERT INTO screen_artifacts (id, node_id, content_hash, artifact_path, anchor_status, created_at)
             VALUES ('55555555-5555-4555-8555-555555555555', '33333333-3333-4333-8333-333333333331', 'sha256-abc', 'screens/home.html', 'ANCHORED', 1000)",
            [],
        )
        .expect("insert screen_artifact");
    }

    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect("V3 12-step rebuild must succeed on populated V1/V2 DB");
    let conn = pool.connection().expect("conn");

    // Verify conditional backup .pre-v3.*.bak exists
    let has_bak = std::fs::read_dir(&cowok_dir)
        .expect("read_dir")
        .filter_map(Result::ok)
        .any(|e| e.file_name().to_string_lossy().contains(".pre-v3."));
    assert!(
        has_bak,
        "Populated pre-V3 DB must create a .pre-v3.<ts>.bak backup"
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let dir_mode = std::fs::metadata(&cowok_dir).unwrap().permissions().mode() & 0o777;
        let db_mode = std::fs::metadata(&db_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700, ".cowok-design directory must be 0700");
        assert_eq!(db_mode, 0o600, "SQLite DB file must be 0600");
    }

    let (graph_ver, graph_layout_ver, tenant_id): (i64, i64, String) = conn
        .query_row(
            "SELECT version, layout_version, tenant_id FROM flow_graphs WHERE id = '22222222-2222-4222-8222-222222222222'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("upgraded graph");
    assert_eq!((graph_ver, graph_layout_ver), (1, 1));
    assert_eq!(tenant_id, "local-default");

    let (src_id, dst_id, trigger_event, edge_ver): (String, String, String, i64) = conn
        .query_row(
            "SELECT source_node_id, target_node_id, trigger_event, version FROM flow_edges WHERE id = '44444444-4444-4444-8444-444444444444'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .expect("upgraded edge");
    assert_eq!(src_id, "33333333-3333-4333-8333-333333333331");
    assert_eq!(dst_id, "33333333-3333-4333-8333-333333333332");
    assert_eq!(trigger_event, "submitOrder");
    assert_eq!(edge_ver, 1);

    let artifact_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM screen_artifacts WHERE id = '55555555-5555-4555-8555-555555555555'", [], |r| r.get(0))
        .expect("artifact count");
    assert_eq!(artifact_count, 1);
}

#[test]
fn it_mig_02_self_loop_and_cross_tenant_composite_fk_enforced() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("fk-and-selfloop.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let conn = pool.connection().expect("conn");

    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES ('p1', 'tenant-a', 'proj-a', 'Proj A', '/tmp/a', '', 'ACTIVE', 1, 1),
                ('p2', 'tenant-b', 'proj-b', 'Proj B', '/tmp/b', '', 'ACTIVE', 1, 1)",
        [],
    )
    .expect("projects");
    conn.execute(
        "INSERT INTO flow_graphs (id, tenant_id, project_id, portal_key, title, version, layout_version, updated_at)
         VALUES ('g1', 'tenant-a', 'p1', 'default', 'Flow A', 1, 1, 1),
                ('g2', 'tenant-b', 'p2', 'default', 'Flow B', 1, 1, 1)",
        [],
    )
    .expect("graphs");
    conn.execute(
        "INSERT INTO flow_nodes (id, graph_id, tenant_id, project_id, screen_key, title, created_at, updated_at)
         VALUES ('n1', 'g1', 'tenant-a', 'p1', 's1', 'S1', 1, 1),
                ('n2', 'g2', 'tenant-b', 'p2', 's2', 'S2', 1, 1)",
        [],
    )
    .expect("nodes");

    // Self-loop must fail CHECK (source_node_id != target_node_id)
    let self_loop = conn.execute(
        "INSERT INTO flow_edges (id, graph_id, tenant_id, project_id, source_node_id, target_node_id, created_at, updated_at)
         VALUES ('e-self', 'g1', 'tenant-a', 'p1', 'n1', 'n1', 1, 1)",
        [],
    );
    assert!(
        self_loop.is_err(),
        "Self-loop edge must be rejected by SQLite CHECK"
    );

    // Cross-tenant/project edge must fail composite FK
    let cross_tenant = conn.execute(
        "INSERT INTO flow_edges (id, graph_id, tenant_id, project_id, source_node_id, target_node_id, created_at, updated_at)
         VALUES ('e-cross', 'g1', 'tenant-a', 'p1', 'n1', 'n2', 1, 1)",
        [],
    );
    assert!(
        cross_tenant.is_err(),
        "Cross-tenant edge must be rejected by composite FK"
    );
}

#[test]
fn it_mig_03_tampered_v3_migration_checksum_fails_closed() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("tampered-checksum.db");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("initial open_wal");
    let conn = pool.connection().expect("conn");
    conn.execute(
        "UPDATE schema_migrations SET checksum_sha256 = 'deadbeef' WHERE version = 3",
        [],
    )
    .expect("tamper checksum");
    drop(conn);

    let reopened = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()));
    assert!(
        reopened.is_err(),
        "Tampered V3 checksum must fail closed on startup"
    );
    let err_msg = format!("{:?}", reopened.unwrap_err());
    assert!(err_msg.contains("MIGRATION_CHECKSUM_MISMATCH"));
}

#[test]
fn schema_02_v2_migration_adds_8_tables_and_workspace_root_unique_index() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v2-migration.db");
    let config = SqliteWalConfig::new(&db_path, dir.path());

    let pool = SqlitePool::open_wal(config).expect("open_wal must succeed");
    let conn = pool.connection().expect("connection");

    // Verify all 8 V2 extension tables exist (AC-08)
    for &table in EXPECTED_V2_TABLES {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |r| r.get(0),
            )
            .expect("v2 table count");
        assert_eq!(count, 1, "Missing mandatory V2 table: {table}");
    }

    // Total domain + extension tables = 24
    let mut total_domain_v2 = 0;
    for &table in EXPECTED_16_TABLES.iter().chain(EXPECTED_V2_TABLES.iter()) {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |r| r.get(0),
            )
            .expect("table count");
        if count == 1 {
            total_domain_v2 += 1;
        }
    }
    assert_eq!(
        total_domain_v2, 24,
        "Must have exactly 24 domain + V2 tables"
    );

    // Verify partial unique index on active projects(workspace_root)
    let idx_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='projects_active_workspace_root_key'",
            [],
            |r| r.get(0),
        )
        .expect("index count");
    assert_eq!(
        idx_count, 1,
        "Must have projects_active_workspace_root_key index"
    );

    // Verify spec_tombstones columns
    let tombstone_cols = get_table_columns(&conn, "spec_tombstones");
    for col in [
        "id",
        "project_id",
        "spec_key",
        "deleted_at",
        "deleted_by",
        "content_sha256_at_deletion",
    ] {
        assert!(
            tombstone_cols.contains(col),
            "spec_tombstones missing column {col}"
        );
    }

    // Verify recovery_commits columns
    let rec_cols = get_table_columns(&conn, "recovery_commits");
    for col in [
        "journal_id",
        "project_id",
        "spec_key",
        "next_rev",
        "applied_at",
        "status",
    ] {
        assert!(
            rec_cols.contains(col),
            "recovery_commits missing column {col}"
        );
    }
}

#[test]
fn tc_05_3_01_v11_migration_adds_snapshot_fork_handoff_columns_and_indexes() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v11-migration.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let conn = pool.connection().expect("connection");

    let fk_on: i64 = conn
        .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
        .expect("foreign_keys");
    assert_eq!(fk_on, 1);

    let v11_sha: String = conn
        .query_row(
            "SELECT checksum_sha256 FROM schema_migrations WHERE version = 11",
            [],
            |r| r.get(0),
        )
        .expect("schema_migrations v11 row");
    assert_eq!(v11_sha, spec_registry::pool::v11_migration_checksum());

    for (ver, expected_sha) in [
        (12i64, spec_registry::pool::v12_migration_checksum()),
        (13i64, spec_registry::pool::v13_migration_checksum()),
        (14i64, spec_registry::pool::v14_migration_checksum()),
        (15i64, spec_registry::pool::v15_migration_checksum()),
    ] {
        let sha: String = conn
            .query_row(
                "SELECT checksum_sha256 FROM schema_migrations WHERE version = ?1",
                [ver],
                |r| r.get(0),
            )
            .expect("schema_migrations epic08 row");
        assert_eq!(sha, expected_sha);
    }

    for (table, expected_cols) in [
        (
            "chat_sessions",
            &["forked_from_session_id", "forked_from_message_id"][..],
        ),
        (
            "chat_artifact_snapshots",
            &["proposal_id", "parent_snapshot_id", "node_snapshot_json"][..],
        ),
        (
            "version_snapshots",
            &[
                "proposal_id",
                "parent_snapshot_id",
                "chat_artifact_snapshot_id",
            ][..],
        ),
        (
            "github_pull_requests",
            &[
                "snapshot_id",
                "handoff_manifest_sha256",
                "visual_diff_summary_json",
            ][..],
        ),
    ] {
        let cols = get_table_columns(&conn, table);
        for col in expected_cols {
            assert!(cols.contains(*col), "{table} missing V11 column {col}");
        }
    }

    for idx_name in [
        "idx_chat_sessions_forked_from",
        "idx_artifact_snapshots_proposal",
        "idx_artifact_snapshots_parent",
        "idx_version_snapshots_proposal",
        "idx_version_snapshots_parent",
        "idx_github_prs_snapshot",
    ] {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name=?1",
                [idx_name],
                |r| r.get(0),
            )
            .expect("index count");
        assert_eq!(count, 1, "Missing mandatory V11 index: {idx_name}");
    }

    // Verify idempotent re-open succeeds cleanly
    drop(conn);
    drop(pool);
    let reopened =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("reopen v11");
    let conn2 = reopened.connection().expect("conn2");
    let fk_violations: usize = conn2
        .prepare("PRAGMA foreign_key_check;")
        .expect("fk check")
        .query_map([], |r| r.get::<_, String>(0))
        .expect("fk rows")
        .count();
    assert_eq!(fk_violations, 0);
}

#[test]
fn tc_v34_01_fresh_genesis_has_v34_tables_columns_indexes_and_checks() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v34-genesis.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open_wal");
    let conn = pool.connection().expect("conn");

    let v34_sha: String = conn
        .query_row(
            "SELECT checksum_sha256 FROM schema_migrations WHERE version = 34",
            [],
            |r| r.get(0),
        )
        .expect("schema_migrations v34 row");
    assert_eq!(v34_sha, spec_registry::pool::v34_migration_checksum());

    let chat_cols = get_table_columns(&conn, "chat_sessions");
    assert!(
        chat_cols.contains("is_pinned"),
        "chat_sessions missing is_pinned"
    );
    assert!(
        chat_cols.contains("session_scope"),
        "chat_sessions missing session_scope"
    );

    let tabs_cols = get_table_columns(&conn, "project_canvas_tabs");
    for col in [
        "tenant_id",
        "project_id",
        "tabs_json",
        "active_tab_id",
        "revision",
        "updated_at",
    ] {
        assert!(tabs_cols.contains(col), "project_canvas_tabs missing {col}");
    }

    let drafts_cols = get_table_columns(&conn, "dashboard_chart_drafts");
    for col in [
        "tenant_id",
        "project_id",
        "draft_key",
        "snapshot_json",
        "revision",
        "updated_at",
    ] {
        assert!(
            drafts_cols.contains(col),
            "dashboard_chart_drafts missing {col}"
        );
    }

    for idx_name in [
        "idx_project_canvas_tabs_project",
        "idx_dashboard_chart_drafts_project",
    ] {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name=?1",
                [idx_name],
                |r| r.get(0),
            )
            .expect("index count");
        assert_eq!(count, 1, "Missing mandatory V34 index: {idx_name}");
    }

    // Seed project + verify defaults, CHECK constraints, and ON DELETE CASCADE
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES ('p-v34', 'tenant-a', 'p-v34', 'Proj V34', '/tmp/p-v34', '', 'ACTIVE', 1000, 1000)",
        [],
    )
    .expect("insert project");

    // Default is_pinned=0, session_scope='project'
    conn.execute(
        "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
         VALUES ('cs-1', 'tenant-a', 'p-v34', 'Default Chat', 'gemini', 1000, 1000)",
        [],
    )
    .expect("insert chat_session");
    let (is_pinned, scope): (i64, String) = conn
        .query_row(
            "SELECT is_pinned, session_scope FROM chat_sessions WHERE id = 'cs-1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("read defaults");
    assert_eq!(is_pinned, 0);
    assert_eq!(scope, "project");

    // Invalid is_pinned (2) and invalid session_scope ('invalid') must fail CHECK
    assert!(
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, is_pinned, created_at, updated_at)
             VALUES ('cs-bad-pin', 'tenant-a', 'p-v34', 'Bad Pin', 'gemini', 2, 1000, 1000)",
            [],
        )
        .is_err(),
        "is_pinned outside (0, 1) must be rejected by CHECK"
    );
    assert!(
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, session_scope, created_at, updated_at)
             VALUES ('cs-bad-scope', 'tenant-a', 'p-v34', 'Bad Scope', 'gemini', 'global', 1000, 1000)",
            [],
        )
        .is_err(),
        "session_scope outside ('project', 'standalone') must be rejected by CHECK"
    );

    conn.execute(
        "INSERT INTO project_canvas_tabs (tenant_id, project_id, tabs_json, active_tab_id, revision, updated_at)
         VALUES ('tenant-a', 'p-v34', '[{\"id\":\"t1\"}]', 't1', 1, 1000)",
        [],
    )
    .expect("insert project_canvas_tabs");
    conn.execute(
        "INSERT INTO dashboard_chart_drafts (tenant_id, project_id, draft_key, snapshot_json, revision, updated_at)
         VALUES ('tenant-a', 'p-v34', 'kpi-main', '{\"kind\":\"bar\"}', 1, 1000)",
        [],
    )
    .expect("insert dashboard_chart_drafts");

    // Deleting project cascades to both V34 tables
    conn.execute("DELETE FROM projects WHERE id = 'p-v34'", [])
        .expect("delete project");
    let tabs_remaining: i64 = conn
        .query_row("SELECT COUNT(*) FROM project_canvas_tabs", [], |r| r.get(0))
        .expect("tabs count");
    let drafts_remaining: i64 = conn
        .query_row("SELECT COUNT(*) FROM dashboard_chart_drafts", [], |r| {
            r.get(0)
        })
        .expect("drafts count");
    assert_eq!(tabs_remaining, 0);
    assert_eq!(drafts_remaining, 0);
}

#[test]
fn tc_v34_02_upgrade_from_v33_backfills_standalone_sessions_and_enforces_checksum() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v33-to-v34-upgrade.db");

    // 1. Create a genesis DB, then roll back only V34 artifacts to construct a realistic populated V33 DB
    {
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("genesis");
        let conn = pool.connection().expect("conn");
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             DROP TABLE project_canvas_tabs;
             DROP TABLE dashboard_chart_drafts;
             CREATE TABLE chat_sessions_v33 (
                 id TEXT PRIMARY KEY NOT NULL,
                 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                 title TEXT NOT NULL,
                 model_provider TEXT NOT NULL DEFAULT 'gemini',
                 created_at BIGINT NOT NULL,
                 updated_at BIGINT NOT NULL,
                 archived_at BIGINT,
                 tenant_id TEXT NOT NULL DEFAULT 'local-default',
                 forked_from_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL,
                 forked_from_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL
             );
             DROP TABLE chat_sessions;
             ALTER TABLE chat_sessions_v33 RENAME TO chat_sessions;
             DELETE FROM schema_migrations WHERE version = 34;
             PRAGMA foreign_keys = ON;",
        )
        .expect("construct populated v33 db");

        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES ('p-real', 'tenant-a', 'p-real', 'Real Project', '/tmp/p-real', '', 'ACTIVE', 1000, 1000),
                    ('__workbench_default__tenant-a', 'tenant-a', 'wb-default', 'Workbench Default', '/tmp/wb-default', '', 'ACTIVE', 1000, 1000)",
            [],
        )
        .expect("seed projects");
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
             VALUES ('cs-project', 'tenant-a', 'p-real', 'Project Chat', 'gemini', 1000, 1000),
                    ('cs-standalone', 'tenant-a', '__workbench_default__tenant-a', 'Standalone Chat', 'gemini', 1000, 1000)",
            [],
        )
        .expect("seed pre-v34 sessions");
    }

    // 2. Re-open via open_wal -> incremental V33 -> V34 upgrade executes apply_v34_columns + V34 SQL
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect("V33 -> V34 incremental upgrade must succeed");
    let conn = pool.connection().expect("conn");

    let v34_sha: String = conn
        .query_row(
            "SELECT checksum_sha256 FROM schema_migrations WHERE version = 34",
            [],
            |r| r.get(0),
        )
        .expect("v34 migration recorded");
    assert_eq!(v34_sha, spec_registry::pool::v34_migration_checksum());

    let (proj_pin, proj_scope): (i64, String) = conn
        .query_row(
            "SELECT is_pinned, session_scope FROM chat_sessions WHERE id = 'cs-project'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("project session");
    assert_eq!((proj_pin, proj_scope.as_str()), (0, "project"));

    let (standalone_pin, standalone_scope): (i64, String) = conn
        .query_row(
            "SELECT is_pinned, session_scope FROM chat_sessions WHERE id = 'cs-standalone'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("standalone session");
    assert_eq!(
        (standalone_pin, standalone_scope.as_str()),
        (0, "standalone")
    );

    let fk_violations: usize = conn
        .prepare("PRAGMA foreign_key_check;")
        .expect("fk check")
        .query_map([], |r| r.get::<_, String>(0))
        .expect("fk rows")
        .count();
    assert_eq!(fk_violations, 0);

    // 3. Idempotent re-open succeeds
    drop(conn);
    drop(pool);
    let pool2 = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect("idempotent V34 reopen");
    let conn2 = pool2.connection().expect("conn2");

    // 4. Tampered V34 checksum fails closed
    conn2
        .execute(
            "UPDATE schema_migrations SET checksum_sha256 = 'bad-v34-sha' WHERE version = 34",
            [],
        )
        .expect("tamper v34");
    drop(conn2);
    drop(pool2);
    let err = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect_err("tampered V34 checksum must fail closed");
    assert!(format!("{err:?}").contains("MIGRATION_CHECKSUM_MISMATCH"));
}

#[test]
fn tc_v54_01_upgrade_backfills_legacy_graph_and_tabs_to_messaged_session() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v53-to-v54-upgrade.db");

    {
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("genesis");
        let conn = pool.connection().expect("conn");
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             DROP TABLE IF EXISTS session_canvas_tabs;
             CREATE TABLE flow_graphs_v53 (
                 id TEXT PRIMARY KEY NOT NULL,
                 tenant_id TEXT NOT NULL DEFAULT 'local-default',
                 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                 portal_key TEXT NOT NULL DEFAULT 'default',
                 title TEXT NOT NULL DEFAULT 'Default Flow',
                 version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
                 layout_version INTEGER NOT NULL DEFAULT 1 CHECK(layout_version >= 1),
                 revision INTEGER NOT NULL DEFAULT 1,
                 updated_at BIGINT NOT NULL,
                 UNIQUE(project_id, portal_key),
                 UNIQUE(id, tenant_id, project_id)
             );
             DROP TABLE flow_graphs;
             ALTER TABLE flow_graphs_v53 RENAME TO flow_graphs;
             DELETE FROM schema_migrations WHERE version = 54;
             PRAGMA foreign_keys = ON;",
        )
        .expect("construct pre-v54 db");

        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES ('p-v54', 'tenant-a', 'p-v54', 'Project V54', '/tmp/p-v54', '', 'ACTIVE', 1000, 1000)",
            [],
        )
        .expect("seed project");
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
             VALUES ('cs-with-msg', 'tenant-a', 'p-v54', 'Active Chat', 'gemini', 1000, 2000),
                    ('cs-empty', 'tenant-a', 'p-v54', 'Empty Chat', 'gemini', 3000, 3000)",
            [],
        )
        .expect("seed sessions");
        conn.execute(
            "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
             VALUES ('msg-1', 'tenant-a', 'cs-with-msg', 'user', 'Build app', 1, 2000)",
            [],
        )
        .expect("seed chat message");
        conn.execute(
            "INSERT INTO flow_graphs (id, tenant_id, project_id, portal_key, title, version, layout_version, revision, updated_at)
             VALUES ('fg-legacy', 'tenant-a', 'p-v54', 'default', 'Legacy Graph', 2, 1, 1, 2000)",
            [],
        )
        .expect("seed pre-v54 graph");
        conn.execute(
            "INSERT INTO flow_nodes (id, graph_id, tenant_id, project_id, screen_key, title, created_at, updated_at)
             VALUES ('fn-legacy-1', 'fg-legacy', 'tenant-a', 'p-v54', 'home', 'Home', 2000, 2000)",
            [],
        )
        .expect("seed legacy node");
        conn.execute(
            "INSERT INTO project_canvas_tabs (tenant_id, project_id, tabs_json, active_tab_id, revision, updated_at)
             VALUES ('tenant-a', 'p-v54', '[{\"id\":\"tab-spec\",\"title\":\"SPEC.md\",\"format\":\"md\"}]', 'tab-spec', 3, 2000)",
            [],
        )
        .expect("seed legacy project_canvas_tabs");
    }

    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect("V53 -> V54 incremental upgrade must succeed");
    let conn = pool.connection().expect("conn");

    let v54_recorded: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 54",
            [],
            |r| r.get(0),
        )
        .expect("v54 recorded");
    assert_eq!(v54_recorded, 1);

    let graph_sid: String = conn
        .query_row(
            "SELECT session_id FROM flow_graphs WHERE id = 'fg-legacy'",
            [],
            |r| r.get(0),
        )
        .expect("graph backfilled session_id");
    assert_eq!(graph_sid, "cs-with-msg");

    let node_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM flow_nodes WHERE graph_id = 'fg-legacy'",
            [],
            |r| r.get(0),
        )
        .expect("nodes preserved");
    assert_eq!(node_count, 1);

    let (msg_tabs, msg_active, msg_rev): (String, String, i64) = conn
        .query_row(
            "SELECT tabs_json, COALESCE(active_tab_id, ''), revision FROM session_canvas_tabs WHERE tenant_id = 'tenant-a' AND session_id = 'cs-with-msg'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("session_canvas_tabs backfilled for messaged session");
    assert!(msg_tabs.contains("SPEC.md"));
    assert_eq!(msg_active, "tab-spec");
    assert_eq!(msg_rev, 3);

    let empty_session_tabs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM session_canvas_tabs WHERE tenant_id = 'tenant-a' AND session_id = 'cs-empty'",
            [],
            |r| r.get(0),
        )
        .expect("empty session tab count");
    assert_eq!(empty_session_tabs, 0);

    let fk_violations: usize = conn
        .prepare("PRAGMA foreign_key_check;")
        .expect("fk check")
        .query_map([], |r| r.get::<_, String>(0))
        .expect("fk rows")
        .count();
    assert_eq!(fk_violations, 0);

    drop(conn);
    drop(pool);
    SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect("idempotent V54 reopen must succeed");
}

#[test]
fn tc_v55_01_causal_turn_ledger_and_truthful_telemetry_constraints() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v55-contract.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open v55");
    let conn = pool.connection().expect("conn");

    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES ('p-v55', 'tenant-v55', 'p-v55', 'V55 Proj', '/tmp/v55', '', 'ACTIVE', 1000, 1000)",
        [],
    )
    .expect("seed project");
    conn.execute(
        "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
         VALUES ('s-v55', 'tenant-v55', 'p-v55', 'Causal Session', 'anthropic', 1000, 1000)",
        [],
    )
    .expect("seed session");

    let active_epoch: i64 = conn
        .query_row(
            "SELECT active_branch_epoch FROM chat_sessions WHERE id = 's-v55'",
            [],
            |r| r.get(0),
        )
        .expect("read active_branch_epoch");
    assert_eq!(active_epoch, 1);

    conn.execute(
        "INSERT INTO session_turns (id, tenant_id, project_id, session_id, seq_no, branch_epoch, idempotency_key, role, provider_id, model_id, content_text, telemetry_source, created_at_ms)
         VALUES ('t1', 'tenant-v55', 'p-v55', 's-v55', 1, 1, 'idem-1', 'user', 'anthropic', 'claude-sonnet', 'Hello', 'provider_actual', 1000)",
        [],
    )
    .expect("insert first causal turn");

    // Duplicate (session_id, branch_epoch, seq_no) must fail closed
    assert!(
        conn.execute(
            "INSERT INTO session_turns (id, tenant_id, project_id, session_id, seq_no, branch_epoch, role, content_text, created_at_ms)
             VALUES ('t1-dup', 'tenant-v55', 'p-v55', 's-v55', 1, 1, 'user', 'Dup', 1001)",
            [],
        )
        .is_err()
    );

    // Duplicate (session_id, idempotency_key) must fail closed
    assert!(
        conn.execute(
            "INSERT INTO session_turns (id, tenant_id, project_id, session_id, seq_no, branch_epoch, idempotency_key, role, content_text, created_at_ms)
             VALUES ('t2-dup-idem', 'tenant-v55', 'p-v55', 's-v55', 2, 1, 'idem-1', 'user', 'Dup idem', 1002)",
            [],
        )
        .is_err()
    );

    // Same seq_no in branch_epoch = 2 succeeds cleanly (Recall/Rewind branch)
    conn.execute(
        "INSERT INTO session_turns (id, tenant_id, project_id, session_id, seq_no, branch_epoch, idempotency_key, role, content_text, created_at_ms)
         VALUES ('t1-b2', 'tenant-v55', 'p-v55', 's-v55', 1, 2, 'idem-2', 'user', 'Rewound prompt', 2000)",
        [],
    )
    .expect("insert rewound branch turn");

    // Verify harness_session_diagnostics v2 columns exist
    let schema_ver: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('harness_session_diagnostics')
             WHERE name IN ('telemetry_schema_version','telemetry_source','provider_input_tokens','provider_cache_read_tokens','recall_count','stall_breaker_count')",
            [],
            |r| r.get(0),
        )
        .expect("pragma v55 diag cols");
    assert_eq!(schema_ver, 6);
}

#[test]
fn tc_v56_01_switch_adapter_and_session_isolation_schema_and_checksum() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v56-contract.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open v56");
    let conn = pool.connection().expect("conn");

    let has_patch_session_id: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('screen_artifact_patches') WHERE name = 'session_id'",
            [],
            |r| r.get(0),
        )
        .expect("pragma screen_artifact_patches.session_id");
    assert_eq!(has_patch_session_id, 1);

    let has_patch_idx: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_screen_artifact_patches_session_screen'",
            [],
            |r| r.get(0),
        )
        .expect("idx_screen_artifact_patches_session_screen");
    assert_eq!(has_patch_idx, 1);

    let has_opaque_blocks_col: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('session_turns') WHERE name = 'provider_opaque_blocks_json'",
            [],
            |r| r.get(0),
        )
        .expect("pragma session_turns.provider_opaque_blocks_json");
    assert_eq!(has_opaque_blocks_col, 1);

    // Checksum tamper detection must fail closed on reopen
    conn.execute(
        "UPDATE schema_migrations SET checksum_sha256 = 'tampered-v56-sha' WHERE version = 56",
        [],
    )
    .expect("tamper v56 checksum");
    drop(conn);
    drop(pool);

    let err = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect_err("tampered V56 checksum must fail closed");
    assert!(
        err.to_string()
            .contains("MIGRATION_CHECKSUM_MISMATCH [V56]"),
        "unexpected error: {err}"
    );
}

#[test]
fn tc_v57_01_byos_threads_and_project_input_chunks_fts5_schema_and_checksum() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("v57-contract.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open v57");
    let conn = pool.connection().expect("conn");

    let spt_cols = get_table_columns(&conn, "session_provider_threads");
    for col in [
        "id",
        "tenant_id",
        "project_id",
        "session_id",
        "adapter_id",
        "profile_key",
        "external_thread_id",
        "thread_epoch",
        "head_turn_id",
        "last_synced_seq",
        "updated_at_ms",
    ] {
        assert!(
            spt_cols.contains(col),
            "session_provider_threads missing column {col}"
        );
    }

    let pic_cols = get_table_columns(&conn, "project_input_chunks");
    for col in [
        "id",
        "tenant_id",
        "project_id",
        "file_relpath",
        "chunk_index",
        "content_text",
        "content_sha256",
        "quarantine_status",
        "created_at_ms",
    ] {
        assert!(
            pic_cols.contains(col),
            "project_input_chunks missing column {col}"
        );
    }

    let fts_exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='project_input_chunks_fts'",
            [],
            |r| r.get(0),
        )
        .expect("fts5 table");
    assert_eq!(fts_exists, 1);

    let wave_cols = get_table_columns(&conn, "orchestrator_waves");
    for col in [
        "id",
        "tenant_id",
        "project_id",
        "session_id",
        "wave_index",
        "max_waves",
        "status",
        "cumulative_tokens",
        "cumulative_cost_micros",
        "output_sha256",
        "checkpoint_json",
        "created_at_ms",
        "updated_at_ms",
    ] {
        assert!(
            wave_cols.contains(col),
            "orchestrator_waves missing column {col}"
        );
    }
    let has_wave_idx: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_orchestrator_waves_scope'",
            [],
            |r| r.get(0),
        )
        .expect("idx_orchestrator_waves_scope");
    assert_eq!(has_wave_idx, 1);
    assert!(
        conn.execute(
            "INSERT INTO orchestrator_waves (id, tenant_id, project_id, session_id, wave_index, max_waves, status, cumulative_tokens, cumulative_cost_micros, output_sha256, checkpoint_json, created_at_ms, updated_at_ms)
             VALUES ('ow-bad', 't-v57', 'p-v57', 's-v57', 4, 3, 'running', 0, 0, 'sha', '{}', 1000, 1000)",
            [],
        )
        .is_err(),
        "wave_index > 3 must fail CHECK constraint"
    );
    conn.execute(
        "INSERT INTO orchestrator_waves (id, tenant_id, project_id, session_id, wave_index, max_waves, status, cumulative_tokens, cumulative_cost_micros, output_sha256, checkpoint_json, created_at_ms, updated_at_ms)
         VALUES ('ow-1', 't-v57', 'p-v57', 's-v57', 1, 3, 'completed', 120, 240, 'sha', '{}', 1000, 1000)",
        [],
    )
    .expect("seed orchestrator_waves");

    // Verify FKs & ON DELETE CASCADE
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES ('p-v57', 't-v57', 'p-v57', 'V57 Proj', '/tmp/v57', '', 'ACTIVE', 1000, 1000)",
        [],
    )
    .expect("seed project");
    conn.execute(
        "INSERT INTO chat_sessions (id, tenant_id, project_id, title, model_provider, created_at, updated_at)
         VALUES ('s-v57', 't-v57', 'p-v57', 'V57 Session', 'claude', 1000, 1000)",
        [],
    )
    .expect("seed session");
    conn.execute(
        "INSERT INTO session_provider_threads (id, tenant_id, project_id, session_id, adapter_id, profile_key, external_thread_id, thread_epoch, head_turn_id, last_synced_seq, updated_at_ms)
         VALUES ('spt-1', 't-v57', 'p-v57', 's-v57', 'claude', 'default', 'ext-1', 1, 'turn-1', 2, 1000)",
        [],
    )
    .expect("seed provider thread");
    conn.execute(
        "INSERT INTO project_input_chunks (id, tenant_id, project_id, file_relpath, chunk_index, content_text, content_sha256, quarantine_status, created_at_ms)
         VALUES ('pic-1', 't-v57', 'p-v57', '.cowok-design/inputs/brief.md', 0, 'hello world', 'sha', 'clean', 1000)",
        [],
    )
    .expect("seed chunk");

    conn.execute("DELETE FROM projects WHERE id = 'p-v57'", [])
        .expect("cascade delete");
    let spt_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM session_provider_threads", [], |r| {
            r.get(0)
        })
        .expect("spt count");
    let pic_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM project_input_chunks", [], |r| {
            r.get(0)
        })
        .expect("pic count");
    assert_eq!(spt_cnt, 0);
    assert_eq!(pic_cnt, 0);

    // Checksum tamper detection must fail closed on reopen
    conn.execute(
        "UPDATE schema_migrations SET checksum_sha256 = 'tampered-v57-sha' WHERE version = 57",
        [],
    )
    .expect("tamper v57 checksum");
    drop(conn);
    drop(pool);

    let err = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path()))
        .expect_err("tampered V57 checksum must fail closed");
    assert!(
        err.to_string()
            .contains("MIGRATION_CHECKSUM_MISMATCH [V57]"),
        "unexpected error: {err}"
    );
}
