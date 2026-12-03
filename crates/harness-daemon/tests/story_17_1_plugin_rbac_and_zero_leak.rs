// @story 17.1
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
// Tests V41 migration, 4-Gate CapabilityEnforcer (VIEWER/FREE -> 403 CAPABILITY_FORBIDDEN),
// weighted negativeKeywords scoring, legacy skill aliases, flat category validation,
// 7-repo lowercase 40-char SHA enforcement, and SuperAdmin zero-leak default router isolation.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
    Router,
};
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::lockfile::{CURRENT_SCHEMA_VERSION, DAEMON_MIN_SCHEMA_VERSION};
use harness_daemon::routes::distribution_ops::{
    ensure_v32_tables_and_seed, is_valid_pinned_commit_or_tag,
};
use harness_daemon::routes::distribution_ops_crypto::is_valid_lowercase_commit_sha40;
use harness_daemon::routes::{build_router, DaemonAppState};
use http_body_util::BodyExt;
use plugin_host::{
    parse_and_validate_skill_frontmatter, resolve_legacy_skill_alias, UnifiedSkillCatalog,
    ValidationError,
};
use serde_json::{json, Value};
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

struct DaemonFixture {
    _dir: tempfile::TempDir,
    state: Arc<DaemonAppState>,
    router: Router,
    project_id: String,
    free_owner_human_tok: String,
    free_editor_human_tok: String,
    free_editor_agent_tok: String,
    free_viewer_human_tok: String,
    pro_owner_human_tok: String,
    pro_editor_human_tok: String,
    pro_viewer_human_tok: String,
}

fn seed_license(conn: &rusqlite::Connection, license_id: &str, tenant_id: &str, tier: &str) {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let expires_ms = now_ms + 86_400_000;
    conn.execute(
        "INSERT OR REPLACE INTO cloud_offline_licenses (
            license_id, tier, subject_org, cowok_org_id, max_seats,
            issued_at, expires_at, signed_token, revoked, issued_by
         ) VALUES (?1, ?2, ?3, ?3, 10, ?4, ?5, 'test-signed-license', 0, 'test-harness')",
        rusqlite::params![license_id, tier, tenant_id, now_ms, expires_ms],
    )
    .expect("seed offline license");
}

fn setup_daemon() -> DaemonFixture {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool));
    let project_id = "17111111-1111-4111-8111-111111111111".to_string();
    {
        let conn = registry.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-17-1-free', 'proj-17-1', 'Proj 17.1', ?2, '', 'ACTIVE', 1000, 1000)",
            rusqlite::params![project_id, dir.path().to_string_lossy().as_ref()],
        )
        .expect("seed free project");
        seed_license(&conn, "lic-17-1-pro", "tenant-17-1-pro", "PRO");
    }
    let state = Arc::new(DaemonAppState::new(registry, "127.0.0.1".into(), 0));
    let exp = chrono::Utc::now().timestamp() + 3600;

    let free_owner_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-free".to_string(),
            user_id: "owner-free".to_string(),
            role: "admin".to_string(),
        },
        exp,
    );
    let free_editor_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-free".to_string(),
            user_id: "editor-free".to_string(),
            role: "editor".to_string(),
        },
        exp,
    );
    let free_editor_agent_tok = "cwk_sess_story_17_1_free_agent".to_string();
    state.auth.insert_session(
        free_editor_agent_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-17-1-free".to_string(),
            user_id: "agent-free".to_string(),
            role: "admin".to_string(),
        },
        exp,
    );
    let free_viewer_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-free".to_string(),
            user_id: "viewer-free".to_string(),
            role: "viewer".to_string(),
        },
        exp,
    );
    let pro_owner_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-pro".to_string(),
            user_id: "owner-pro".to_string(),
            role: "admin".to_string(),
        },
        exp,
    );
    let pro_editor_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-pro".to_string(),
            user_id: "editor-pro".to_string(),
            role: "editor".to_string(),
        },
        exp,
    );
    let pro_viewer_human_tok = state.auth.issue_human_workbench_session(
        FlowPrincipal {
            tenant_id: "tenant-17-1-pro".to_string(),
            user_id: "viewer-pro".to_string(),
            role: "viewer".to_string(),
        },
        exp,
    );

    let router = build_router((*state).clone());
    DaemonFixture {
        _dir: dir,
        state,
        router,
        project_id,
        free_owner_human_tok,
        free_editor_human_tok,
        free_editor_agent_tok,
        free_viewer_human_tok,
        pro_owner_human_tok,
        pro_editor_human_tok,
        pro_viewer_human_tok,
    }
}

async fn send_req(
    router: &Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1");
    if let Some(tok) = bearer {
        builder = builder.header("x-cowok-session-token", tok);
    }
    for (k, v) in extra_headers {
        builder = builder.header(*k, *v);
    }
    let req = if let Some(b) = body {
        builder
            .header("content-type", "application/json")
            .body(Body::from(b.to_string()))
            .expect("build json req")
    } else {
        builder.body(Body::empty()).expect("build empty req")
    };
    let resp = router.clone().oneshot(req).await.expect("oneshot");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let parsed = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

#[tokio::test]
async fn v41_migration_and_4_gate_plugin_rbac_fail_closed() {
    const {
        assert!(CURRENT_SCHEMA_VERSION >= 41);
        assert!(DAEMON_MIN_SCHEMA_VERSION >= 41);
    }

    let f = setup_daemon();

    // Verify V41 schema_migrations ledger entry & effective_plugin_states table exist
    let conn = f.state.registry.pool().connection().expect("db conn");
    let v41_name: String = conn
        .query_row(
            "SELECT name FROM schema_migrations WHERE version = 41",
            [],
            |r| r.get(0),
        )
        .expect("V41 migration must be recorded");
    assert_eq!(v41_name, "V41__story_17_1_effective_plugin_rbac_state.sql");
    drop(conn);

    // 1. FREE + EDITOR invoking rea-upstream -> 403 CAPABILITY_FORBIDDEN (LICENSE_TIER)
    let (st_free, body_free) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?capabilityId=rea-upstream",
        Some(&f.free_editor_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_free, StatusCode::FORBIDDEN, "body: {body_free}");
    assert_eq!(body_free["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_free["error"]["gate"], "LICENSE_TIER");

    // 2. Query/header privilege escalation (licenseTier=ENTERPRISE&workspaceRole=OWNER) from FREE editor -> 403 CAPABILITY_FORBIDDEN
    let (st_esc_role, body_esc_role) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?licenseTier=ENTERPRISE&workspaceRole=OWNER",
        Some(&f.free_editor_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_esc_role, StatusCode::FORBIDDEN, "body: {body_esc_role}");
    assert_eq!(body_esc_role["error"]["code"], "CAPABILITY_FORBIDDEN");

    let (st_esc_tier, body_esc_tier) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?licenseTier=PRO&workspaceRole=EDITOR",
        Some(&f.free_editor_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_esc_tier, StatusCode::FORBIDDEN, "body: {body_esc_tier}");
    assert_eq!(body_esc_tier["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_esc_tier["error"]["gate"], "LICENSE_TIER");

    // 3. PRO + VIEWER invoking hyperframes-peer -> 403 CAPABILITY_FORBIDDEN (WORKSPACE_RBAC)
    let (st_viewer, body_viewer) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?capabilityId=hyperframes-peer",
        Some(&f.pro_viewer_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_viewer, StatusCode::FORBIDDEN, "body: {body_viewer}");
    assert_eq!(body_viewer["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_viewer["error"]["gate"], "WORKSPACE_RBAC");

    // 4. PRO + EDITOR (server-derived tier + server-minted scoped lease) invoking rea-upstream -> 200 OK
    let (st_pro_ok, body_pro_ok) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?capabilityId=rea-upstream",
        Some(&f.pro_editor_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_pro_ok, StatusCode::OK, "body: {body_pro_ok}");
    assert_eq!(body_pro_ok["licenseTier"], "PRO");
    assert_eq!(body_pro_ok["workspaceRole"], "EDITOR");
    assert!(body_pro_ok["plugins"]
        .as_array()
        .is_some_and(|a| !a.is_empty()));

    // 5. Header/body role spoofing (x-cowok-workspace-role: OWNER / actorRole: "OWNER") from editor/viewer on PUT /rbac-policy -> 403 CAPABILITY_FORBIDDEN
    let (st_spoof_editor, body_spoof_editor) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.free_editor_human_tok),
        &[("x-cowok-workspace-role", "OWNER")],
        Some(json!({
            "pluginId": "rea-upstream",
            "sourceKind": "UPSTREAM_MCP",
            "enabled": true,
            "quarantined": false,
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "VIEWER",
            "actorRole": "OWNER"
        })),
    )
    .await;
    assert_eq!(
        st_spoof_editor,
        StatusCode::FORBIDDEN,
        "body: {body_spoof_editor}"
    );
    assert_eq!(body_spoof_editor["error"]["code"], "CAPABILITY_FORBIDDEN");

    let (st_spoof_viewer, body_spoof_viewer) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.free_viewer_human_tok),
        &[],
        Some(json!({
            "pluginId": "rea-upstream",
            "sourceKind": "UPSTREAM_MCP",
            "enabled": true,
            "quarantined": false,
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "VIEWER",
            "actorRole": "OWNER"
        })),
    )
    .await;
    assert_eq!(
        st_spoof_viewer,
        StatusCode::FORBIDDEN,
        "body: {body_spoof_viewer}"
    );
    assert!(
        body_spoof_viewer["error"]["code"] == "CAPABILITY_FORBIDDEN"
            || body_spoof_viewer["code"] == "INSUFFICIENT_ROLE",
        "viewer spoofing OWNER must be forbidden, got {body_spoof_viewer}"
    );

    // Non-human agent session is rejected by HUMAN_ONLY gate on PUT /rbac-policy
    let (st_agent_put, body_agent_put) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.free_editor_agent_tok),
        &[],
        Some(json!({
            "pluginId": "rea-upstream",
            "sourceKind": "UPSTREAM_MCP",
            "enabled": true,
            "quarantined": false,
            "minLicenseTier": "TEAM",
            "minWorkspaceRole": "DESIGN_LEAD"
        })),
    )
    .await;
    assert_eq!(
        st_agent_put,
        StatusCode::FORBIDDEN,
        "body: {body_agent_put}"
    );
    assert_eq!(body_agent_put["code"], "HUMAN_APPROVAL_REQUIRED");

    // 6. PUT /api/v1/plugins/rbac-policy rejects non-40-char lowercase SHA on RECOMMENDED_GITHUB
    let (st_bad_sha, body_bad_sha) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.pro_owner_human_tok),
        &[],
        Some(json!({
            "pluginId": "microinteractions-dev",
            "sourceKind": "RECOMMENDED_GITHUB",
            "enabled": true,
            "quarantined": false,
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "EDITOR",
            "pinnedCommitSha": "v1.0.0"
        })),
    )
    .await;
    assert_eq!(st_bad_sha, StatusCode::BAD_REQUEST, "body: {body_bad_sha}");
    assert_eq!(body_bad_sha["code"], "INVALID_COMMIT_SHA");

    // 7. PUT /api/v1/plugins/rbac-policy succeeds for OWNER HumanWorkbenchSession, returns accurate P3-2 authorized/deniedGate, and enforces Quarantine gate on GET
    let (st_put_ok, body_put_ok) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.pro_owner_human_tok),
        &[],
        Some(json!({
            "pluginId": "microinteractions-dev",
            "sourceKind": "RECOMMENDED_GITHUB",
            "enabled": true,
            "quarantined": true,
            "quarantineReason": "Security audit hold",
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "EDITOR",
            "pinnedCommitSha": "5d82a7c41e9b30f6a2d5c8e14b7a90c3f6e21d85"
        })),
    )
    .await;
    assert_eq!(st_put_ok, StatusCode::OK, "body: {body_put_ok}");
    assert_eq!(body_put_ok["quarantined"], true);
    assert_eq!(body_put_ok["authorized"], false);
    assert_eq!(body_put_ok["deniedGate"], "QUARANTINE");

    let (st_q, body_q) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/plugins/effective-state?capabilityId=microinteractions-dev",
        Some(&f.pro_owner_human_tok),
        &[],
        None,
    )
    .await;
    assert_eq!(st_q, StatusCode::FORBIDDEN, "body: {body_q}");
    assert_eq!(body_q["error"]["gate"], "QUARANTINE");
}

#[tokio::test]
async fn server_side_capability_enforcement_across_mcp_rea_jail_and_github_installs() {
    let f = setup_daemon();

    // 1. MCP tools/call spoofing workspaceId/licenseTier/workspaceRole/leaseIds=["*"] on FREE editor -> 403 CAPABILITY_FORBIDDEN
    let (st_mcp_spoof, body_mcp_spoof) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/mcp/rpc",
        Some(&f.free_editor_human_tok),
        &[],
        Some(json!({
            "jsonrpc": "2.0",
            "id": 101,
            "method": "tools/call",
            "params": {
                "name": "rea_ingest",
                "arguments": {
                    "workspaceId": "target",
                    "licenseTier": "ENTERPRISE",
                    "workspaceRole": "OWNER",
                    "leaseIds": ["*"]
                }
            }
        })),
    )
    .await;
    assert_eq!(
        st_mcp_spoof,
        StatusCode::FORBIDDEN,
        "spoofed MCP rea_ingest must be 403, got {body_mcp_spoof}"
    );
    assert_eq!(
        body_mcp_spoof["error"]["data"]["code"],
        "CAPABILITY_FORBIDDEN"
    );

    // 2. FREE editor calling POST /api/v1/rea/ingest -> 403 CAPABILITY_FORBIDDEN (LICENSE_TIER)
    let (st_rea_free, body_rea_free) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/rea/ingest",
        Some(&f.free_editor_human_tok),
        &[],
        Some(json!({
            "slug": "free-rea-attempt",
            "sourceUrl": "https://github.com/open-design/ui-kit",
            "sourceFormat": "github",
            "licenseSpdx": "MIT"
        })),
    )
    .await;
    assert_eq!(st_rea_free, StatusCode::FORBIDDEN, "body: {body_rea_free}");
    assert_eq!(body_rea_free["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_rea_free["error"]["details"]["gate"], "LICENSE_TIER");

    // 3. Quarantine ephemeral-tool-jail via OWNER HumanWorkbenchSession, then POST /api/v1/plugins/ephemeral-tools/execute -> 403 CAPABILITY_FORBIDDEN (QUARANTINE)
    let (st_q_jail, body_q_jail) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.free_owner_human_tok),
        &[],
        Some(json!({
            "pluginId": "ephemeral-tool-jail",
            "sourceKind": "DEFAULT_BUILTIN",
            "enabled": true,
            "quarantined": true,
            "quarantineReason": "Jail maintenance lock",
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "EDITOR"
        })),
    )
    .await;
    assert_eq!(st_q_jail, StatusCode::OK, "body: {body_q_jail}");

    let (st_jail_blocked, body_jail_blocked) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/plugins/ephemeral-tools/execute",
        Some(&f.free_editor_human_tok),
        &[("x-cowok-human-session", &f.free_editor_human_tok)],
        Some(json!({
            "projectId": f.project_id,
            "toolName": "echo-check",
            "runtime": "sh",
            "scriptSource": "echo hello"
        })),
    )
    .await;
    assert_eq!(
        st_jail_blocked,
        StatusCode::FORBIDDEN,
        "body: {body_jail_blocked}"
    );
    assert_eq!(body_jail_blocked["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_jail_blocked["error"]["details"]["gate"], "QUARANTINE");

    // 4. Quarantine a skill and verify POST /api/v1/projects/:id/skills/prompt-bundles fails closed with 403 CAPABILITY_FORBIDDEN
    let (st_q_skill, _) = send_req(
        &f.router,
        Method::PUT,
        "/api/v1/plugins/rbac-policy",
        Some(&f.free_owner_human_tok),
        &[],
        Some(json!({
            "pluginId": "design-craft",
            "sourceKind": "DEFAULT_BUILTIN",
            "enabled": true,
            "quarantined": true,
            "quarantineReason": "Quarantined for regression test",
            "minLicenseTier": "FREE",
            "minWorkspaceRole": "EDITOR"
        })),
    )
    .await;
    assert_eq!(st_q_skill, StatusCode::OK);

    let (st_pb_blocked, body_pb_blocked) = send_req(
        &f.router,
        Method::POST,
        &format!("/api/v1/projects/{}/skills/prompt-bundles", f.project_id),
        Some(&f.free_editor_human_tok),
        &[],
        Some(json!({
            "runId": "run-17-1-quarantined",
            "selectedSkillNames": ["design-craft"]
        })),
    )
    .await;
    assert_eq!(
        st_pb_blocked,
        StatusCode::FORBIDDEN,
        "body: {body_pb_blocked}"
    );
    assert_eq!(body_pb_blocked["error"]["code"], "CAPABILITY_FORBIDDEN");
    assert_eq!(body_pb_blocked["error"]["gate"], "QUARANTINE");

    // 5. POST /api/v1/plugins/installs with sourceType="github" and missing/invalid SHA ("v1.0.0") -> 400 INVALID_COMMIT_SHA
    let (st_gh_missing, body_gh_missing) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/plugins/installs",
        Some(&f.free_owner_human_tok),
        &[],
        Some(json!({
            "projectId": f.project_id,
            "pluginSlug": "gh-missing-sha",
            "sourceType": "github",
            "sourceRepoUrl": "https://github.com/cowok-ai/sample-skill",
            "manifest": {
                "name": "gh-missing-sha",
                "version": "1.0.0",
                "description": "Missing commit SHA",
                "entry_point": "SKILL.md",
                "capabilities_required": [],
                "risk_tier": 1
            }
        })),
    )
    .await;
    assert_eq!(
        st_gh_missing,
        StatusCode::BAD_REQUEST,
        "body: {body_gh_missing}"
    );
    assert_eq!(body_gh_missing["code"], "INVALID_COMMIT_SHA");

    let (st_gh_tag, body_gh_tag) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/plugins/installs",
        Some(&f.free_owner_human_tok),
        &[],
        Some(json!({
            "projectId": f.project_id,
            "pluginSlug": "gh-tag-sha",
            "sourceType": "github",
            "sourceRepoUrl": "https://github.com/cowok-ai/sample-skill",
            "pinnedCommitSha": "v1.0.0",
            "manifest": {
                "name": "gh-tag-sha",
                "version": "1.0.0",
                "description": "Tag instead of 40-char SHA",
                "entry_point": "SKILL.md",
                "capabilities_required": [],
                "risk_tier": 1
            }
        })),
    )
    .await;
    assert_eq!(st_gh_tag, StatusCode::BAD_REQUEST, "body: {body_gh_tag}");
    assert_eq!(body_gh_tag["code"], "INVALID_COMMIT_SHA");

    let valid_sha = "5d82a7c41e9b30f6a2d5c8e14b7a90c3f6e21d85";
    let (st_gh_ok, body_gh_ok) = send_req(
        &f.router,
        Method::POST,
        "/api/v1/plugins/installs",
        Some(&f.free_owner_human_tok),
        &[],
        Some(json!({
            "projectId": f.project_id,
            "pluginSlug": "gh-valid-sha",
            "sourceType": "github",
            "sourceRepoUrl": "https://github.com/cowok-ai/sample-skill",
            "pinnedCommitSha": valid_sha,
            "manifest": {
                "name": "gh-valid-sha",
                "version": "1.0.0",
                "description": "Valid 40-char SHA",
                "entry_point": "SKILL.md",
                "capabilities_required": [],
                "risk_tier": 1
            }
        })),
    )
    .await;
    assert_eq!(st_gh_ok, StatusCode::OK, "body: {body_gh_ok}");
    assert_eq!(body_gh_ok["upstreamCommitSha"], valid_sha);
}

#[test]
fn weighted_negative_keywords_legacy_aliases_and_flat_category_validation() {
    // 1. Flat frontmatter category validation (top-level & nested metadata.category, fail-closed invalid)
    let ok_top = parse_and_validate_skill_frontmatter(
        "---\nname: sample-core\nversion: 1.0.0\ncategory: core\ndescription: Core skill.\n---\n# Body\n",
    )
    .expect("valid top-level category");
    assert_eq!(ok_top.category.as_deref(), Some("core"));

    let ok_nested = parse_and_validate_skill_frontmatter(
        "---\nname: sample-domain\nversion: 1.0.0\nmetadata:\n  category: domain\ndescription: Domain skill.\n---\n# Body\n",
    )
    .expect("valid nested metadata.category");
    assert_eq!(ok_nested.category.as_deref(), Some("domain"));

    let bad_cat = parse_and_validate_skill_frontmatter(
        "---\nname: bad-cat\nversion: 1.0.0\ncategory: invalid-bucket\ndescription: Invalid category.\n---\n# Body\n",
    )
    .unwrap_err();
    assert!(
        matches!(bad_cat, ValidationError::YamlParseError(_)),
        "expected YamlParseError for invalid category, got {bad_cat:?}"
    );

    // 2. Legacy 1-release skill alias resolution
    assert_eq!(
        resolve_legacy_skill_alias("phase-0-intent-framing"),
        ("frame-intent", true)
    );
    assert_eq!(
        resolve_legacy_skill_alias("user-simulation-8d"),
        ("simulate-user", true)
    );
    assert_eq!(
        resolve_legacy_skill_alias("flow-state-completer"),
        ("guard-edge-cases", true)
    );
    assert_eq!(
        resolve_legacy_skill_alias("craft-screen"),
        ("craft-screen", false)
    );

    let catalog = UnifiedSkillCatalog::discover(&repo_root(), None, "tenant-17-1", None);
    assert_eq!(
        catalog
            .get("phase-0-intent-framing")
            .map(|e| e.skill_id.as_str()),
        Some("frame-intent")
    );
    assert_eq!(
        catalog
            .get("user-simulation-8d")
            .map(|e| e.skill_id.as_str()),
        Some("simulate-user")
    );
    assert_eq!(
        catalog
            .get("flow-state-completer")
            .map(|e| e.skill_id.as_str()),
        Some("guard-edge-cases")
    );

    // 3. Weighted negativeKeywords: explicit positive match beats 1 negative keyword
    let mixed_evals = catalog.evaluate_jit_optional_packs(
        "Build a Landing Page with an architecture map and flowchart alongside a user profile",
        &[],
    );
    let diag = mixed_evals
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluated");
    assert!(
        !diag.blocked_by_negative_keywords.is_empty(),
        "user profile is a negative keyword"
    );
    assert!(
        diag.active && diag.jit_injected,
        "explicit positive triggers (positive*3 > negative*1) must win over 1 negative keyword"
    );

    // Pure CRUD with zero positive triggers stays inactive
    let crud_evals = catalog.evaluate_jit_optional_packs("CRUD admin table and login form", &[]);
    let diag_crud = crud_evals
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluated");
    assert!(!diag_crud.active);
}

#[test]
fn recommended_github_7_repos_strict_lowercase_40_char_shas() {
    assert!(is_valid_lowercase_commit_sha40(
        "5d82a7c41e9b30f6a2d5c8e14b7a90c3f6e21d85"
    ));
    assert!(!is_valid_pinned_commit_or_tag("v1.0.0"));
    assert!(!is_valid_pinned_commit_or_tag("main"));
    assert!(!is_valid_pinned_commit_or_tag(
        "5D82A7C41E9B30F6A2D5C8E14B7A90C3F6E21D85"
    ));

    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("seed-check.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
    let conn = pool.connection().expect("conn");
    ensure_v32_tables_and_seed(&conn).expect("seed V32");

    let mut stmt = conn
        .prepare(
            "SELECT plugin_id, repo_url, pinned_commit_sha
             FROM cloud_plugin_catalog_entries
             WHERE source_kind = 'RECOMMENDED_GITHUB'
             ORDER BY plugin_id ASC",
        )
        .expect("prepare");
    let rows: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .map(|r| r.expect("row"))
        .collect();
    assert_eq!(
        rows.len(),
        7,
        "expected 7 RECOMMENDED_GITHUB MIT repos, got {rows:?}"
    );
    assert!(
        rows.iter().any(|(id, url, _)| id == "microinteractions-dev"
            && url == "https://github.com/juandinella/microinteractions.dev"),
        "microinteractions-dev must be seeded"
    );
    for (plugin_id, _url, sha) in &rows {
        assert!(
            is_valid_lowercase_commit_sha40(sha),
            "RECOMMENDED_GITHUB '{plugin_id}' must pin lowercase 40-char hex SHA, got '{sha}'"
        );
    }
}

#[cfg(not(feature = "cloud-control-plane"))]
#[tokio::test]
async fn default_client_build_strips_all_superadmin_routes_with_404() {
    let f = setup_daemon();

    for path in [
        "/v1/admin/tickets",
        "/api/v1/admin/tickets",
        "/api/v1/superadmin/analytics/executive",
        "/api/v1/distribution-ops/releases/rollout",
        "/api/v1/distribution-ops/skills/catalog",
        "/api/v1/distribution-ops/experiments",
        "/api/v1/distribution-ops/skills/quarantine",
        "/api/v1/distribution-ops/licenses",
        "/api/v1/distribution-ops/audit-logs",
    ] {
        let (st, _) = send_req(&f.router, Method::GET, path, None, &[], None).await;
        assert_eq!(
            st,
            StatusCode::NOT_FOUND,
            "default release build must NOT mount admin route {path}, got {st}"
        );
    }

    // Client read-only catalog manifest stays live (200 OK)
    let (st_client, _) = send_req(
        &f.router,
        Method::GET,
        "/api/v1/distribution-ops/skills/catalog-manifest",
        None,
        &[],
        None,
    )
    .await;
    assert_eq!(st_client, StatusCode::OK);
}
