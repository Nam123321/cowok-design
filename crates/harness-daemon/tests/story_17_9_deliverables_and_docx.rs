// @story 17.9
// @implements AC-01, AC-02, AC-03, AC-05 (V48 Fresh+Upgrade Migration, 2-Tier Key Roundtrips, .docx Intake + Zip-Bomb/XXE Guard, Multi-Deck OCC Isolation, Bidirectional Sync-Blueprint & 3-Tier Collect->Promote->Compiler R33->Demote)
use std::collections::BTreeMap;
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use base64::Engine as _;
use chrono::Utc;
use constraint_engine::spec_compiler::SpecConstraintCompiler;
use constraint_engine::ConstraintSeverity;
use domain::{CanonicalSpecKey, DeliverableKind, DeliverableSpecKey, ProjectSpecKey, SpecTier};
use harness_daemon::build_router;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::routes::deliverables::deliverables_router;
use harness_daemon::routes::DaemonAppState;
use html_forge::project_sync_refactor::{
    execute_project_sync, NoopSpecCompilerHook, PendingSyncChange, ProjectSyncScreenInput,
    SyncChangeCategory, SyncDecisionTier, SyncItemDecision,
};
use html_forge::visual_qc::{
    evaluate_layer2_spec_compiled_rules, DynamicRuleStatus, SpecCompiledQcContract,
};
use http_body_util::BodyExt;
use presentation_cms::MAX_DOCX_DOCUMENT_XML_BYTES;
use rusqlite::params;
use serde_json::Value;
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_test_state() -> (TempDir, DaemonAppState, String, String) {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join(".cowok-design/cowok-design.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("open wal");
    let registry = Arc::new(SpecRegistry::new(pool.clone()));
    let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 4170);
    let project_id = Uuid::new_v4().to_string();
    let ws = dir
        .path()
        .canonicalize()
        .expect("canon")
        .display()
        .to_string();
    let now = Utc::now().timestamp_millis();
    let conn = pool.connection().expect("conn");
    conn.execute(
        "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
         VALUES (?1, 'tenant-17-9', ?2, 'Tallyn CRM', ?3, 'Multi-deliverable B2B CRM', 'ACTIVE', ?4, ?4)",
        params![
            project_id,
            format!("tallyn-{}", &project_id[..8]),
            ws,
            now
        ],
    )
    .expect("seed project");
    let session_token = format!("sess-17-9-{}", Uuid::new_v4());
    state.auth.insert_session(
        session_token.clone(),
        FlowPrincipal {
            tenant_id: "tenant-17-9".to_string(),
            user_id: "designer-17-9".to_string(),
            role: "editor".to_string(),
        },
        Utc::now().timestamp() + 3600,
    );
    (dir, state, project_id, session_token)
}

fn editor_principal() -> FlowPrincipal {
    FlowPrincipal {
        tenant_id: "tenant-17-9".to_string(),
        user_id: "designer-17-9".to_string(),
        role: "editor".to_string(),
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

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn build_stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut cd = Vec::new();
    for (name, data) in entries {
        let name_bytes = name.as_bytes();
        let crc = crc32_ieee(data);
        let size = u32::try_from(data.len()).unwrap();
        let name_len = u16::try_from(name_bytes.len()).unwrap();
        let offset = u32::try_from(out.len()).unwrap();

        // Local file header
        out.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0u16.to_le_bytes()); // flags
        out.extend_from_slice(&0u16.to_le_bytes()); // method = stored
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0u16.to_le_bytes()); // mod date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&name_len.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        // Central directory header
        cd.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        cd.extend_from_slice(&20u16.to_le_bytes()); // version made by
        cd.extend_from_slice(&20u16.to_le_bytes()); // version needed
        cd.extend_from_slice(&0u16.to_le_bytes()); // flags
        cd.extend_from_slice(&0u16.to_le_bytes()); // method = stored
        cd.extend_from_slice(&0u16.to_le_bytes()); // mod time
        cd.extend_from_slice(&0u16.to_le_bytes()); // mod date
        cd.extend_from_slice(&crc.to_le_bytes());
        cd.extend_from_slice(&size.to_le_bytes());
        cd.extend_from_slice(&size.to_le_bytes());
        cd.extend_from_slice(&name_len.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes()); // extra len
        cd.extend_from_slice(&0u16.to_le_bytes()); // comment len
        cd.extend_from_slice(&0u16.to_le_bytes()); // disk number
        cd.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        cd.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        cd.extend_from_slice(&offset.to_le_bytes());
        cd.extend_from_slice(name_bytes);
    }
    let cd_offset = u32::try_from(out.len()).unwrap();
    let cd_size = u32::try_from(cd.len()).unwrap();
    let count = u16::try_from(entries.len()).unwrap();
    out.extend_from_slice(&cd);
    // End of central directory
    out.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn build_docx_bytes(document_xml: &str, extra_entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut entries = Vec::with_capacity(2 + extra_entries.len());
    entries.push(("[Content_Types].xml", b"<Types/>".as_slice()));
    entries.push(("word/document.xml", document_xml.as_bytes()));
    for (name, data) in extra_entries {
        entries.push((*name, *data));
    }
    build_stored_zip(&entries)
}

#[test]
fn it_17_9_01_v48_fresh_genesis_and_upgrade_from_v47_preserve_cas_and_allow_docx() {
    // 1. Fresh genesis includes V48 tables, presentation_decks columns, and cas_blobs 'docx' CHECK
    let fresh_dir = TempDir::new().expect("fresh dir");
    let fresh_db = fresh_dir.path().join(".cowok-design/cowok-design.sqlite3");
    let fresh_pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&fresh_db, fresh_dir.path())).expect("fresh wal");
    let conn = fresh_pool.connection().expect("conn");
    let v48_ver: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 48",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(v48_ver, 1);

    let now = Utc::now().timestamp_millis();
    conn.execute(
        "INSERT INTO cas_blobs (sha256, tenant_id, byte_size, mime_type, file_ext, storage_relpath, ref_count, gc_lease_until, created_at)
         VALUES (?1, 'tenant-17-9', 2048, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx', 'blobs/doc.docx', 1, 0, ?2)",
        params!["a".repeat(64), now],
    )
    .expect("fresh V48 cas_blobs must allow 'docx'");

    // 2. Simulate an upgrade from pre-V48 database: remove V48 migration ledger + drop V48 tables/rebuild cas_blobs to V47, then reopen
    drop(conn);
    drop(fresh_pool);

    let upg_dir = TempDir::new().expect("upg dir");
    let upg_db = upg_dir.path().join(".cowok-design/cowok-design.sqlite3");
    {
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&upg_db, upg_dir.path())).expect("seed");
        let c = pool.connection().expect("conn");
        c.execute_batch(
            "PRAGMA foreign_keys = OFF;
             DELETE FROM schema_migrations WHERE version = 48;
             DROP TABLE IF EXISTS project_pattern_entries;
             DROP TABLE IF EXISTS deliverable_spec_documents;
             DROP TABLE IF EXISTS deliverable_capsules;
             CREATE TABLE cas_blobs_v47_tmp (
                 sha256 TEXT PRIMARY KEY NOT NULL,
                 tenant_id TEXT NOT NULL DEFAULT 'local-default',
                 byte_size BIGINT NOT NULL CHECK (byte_size > 0),
                 mime_type TEXT NOT NULL,
                 file_ext TEXT NOT NULL CHECK (file_ext IN ('csv','tsv','xlsx','fig','pdf','png','svg','txt','md')),
                 storage_relpath TEXT NOT NULL,
                 ref_count INTEGER NOT NULL DEFAULT 1 CHECK (ref_count >= 0),
                 gc_lease_until BIGINT NOT NULL DEFAULT 0,
                 created_at BIGINT NOT NULL
             );
             INSERT INTO cas_blobs_v47_tmp (sha256, tenant_id, byte_size, mime_type, file_ext, storage_relpath, ref_count, gc_lease_until, created_at)
             VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'local-default', 100, 'text/markdown', 'md', 'blobs/old.md', 1, 0, 1000);
             DROP TABLE cas_blobs;
             ALTER TABLE cas_blobs_v47_tmp RENAME TO cas_blobs;",
        )
        .expect("simulate v47 db");
        // Also recreate presentation_decks without V48 columns so ALTER TABLE runs cleanly
        c.execute_batch(
            "CREATE TABLE presentation_decks_v47_tmp (
                 id TEXT PRIMARY KEY NOT NULL,
                 project_id TEXT NOT NULL,
                 title TEXT NOT NULL,
                 theme_preset TEXT NOT NULL,
                 aspect_ratio TEXT NOT NULL DEFAULT '16:9',
                 deck_protocol_version INTEGER NOT NULL DEFAULT 1,
                 deck_mode TEXT NOT NULL DEFAULT 'multi-page',
                 slides_count INTEGER NOT NULL DEFAULT 0,
                 revision INTEGER NOT NULL DEFAULT 0,
                 last_exported_at BIGINT,
                 updated_at BIGINT NOT NULL
             );
             DROP TABLE presentation_decks;
             ALTER TABLE presentation_decks_v47_tmp RENAME TO presentation_decks;
             PRAGMA foreign_keys = ON;",
        )
        .expect("simulate v47 decks");
    }

    let upgraded = SqlitePool::open_wal(SqliteWalConfig::new(&upg_db, upg_dir.path()))
        .expect("upgrade to V48");
    let uconn = upgraded.connection().expect("uconn");
    let preserved_md_rows: i64 = uconn
        .query_row(
            "SELECT COUNT(*) FROM cas_blobs WHERE file_ext = 'md'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(preserved_md_rows, 1);

    // Confirm upgraded DB accepts 'docx' and has capsule_id on presentation_decks
    uconn
        .execute(
            "INSERT INTO cas_blobs (sha256, tenant_id, byte_size, mime_type, file_ext, storage_relpath, ref_count, gc_lease_until, created_at)
             VALUES (?1, 'local-default', 512, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx', 'blobs/new.docx', 1, 0, 2000)",
            params!["c".repeat(64)],
        )
        .expect("upgraded V48 cas_blobs allows 'docx'");
    let deck_cols: Vec<String> = {
        let mut stmt = uconn
            .prepare("PRAGMA table_info(presentation_decks)")
            .unwrap();
        stmt.query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .filter_map(Result::ok)
            .collect()
    };
    assert!(deck_cols.contains(&"capsule_id".to_string()));
    assert!(deck_cols.contains(&"blueprint_spec_rev".to_string()));
    assert!(deck_cols.contains(&"source_attachment_ids_json".to_string()));
}

#[test]
fn it_17_9_02_two_tier_spec_key_and_alias_roundtrips() {
    assert_eq!(ProjectSpecKey::ALL.len(), 4);
    assert_eq!(DeliverableSpecKey::ALL.len(), 5);
    assert_eq!(DeliverableKind::Deck.dir_segment(), "decks");
    assert_eq!(DeliverableKind::Website.dir_segment(), "websites");
    assert_eq!(DeliverableKind::App.dir_segment(), "apps");

    for k in ProjectSpecKey::ALL {
        let canon = k.to_canonical();
        assert_eq!(canon.tier(), SpecTier::ProjectUniversal);
        assert_eq!(CanonicalSpecKey::parse(k.as_str()).unwrap(), canon);
        assert_eq!(CanonicalSpecKey::parse_hidden_key(k.stem()).unwrap(), canon);
        assert_eq!(ProjectSpecKey::parse(canon.as_str()).unwrap(), k);
        assert_eq!(ProjectSpecKey::parse(canon.legacy_alias()).unwrap(), k);
    }
    for k in DeliverableSpecKey::ALL {
        let canon = k.to_canonical();
        assert_eq!(canon.tier(), SpecTier::DeliverableCapsule);
        assert_eq!(CanonicalSpecKey::parse(k.as_str()).unwrap(), canon);
        assert_eq!(CanonicalSpecKey::parse_hidden_key(k.stem()).unwrap(), canon);
        assert_eq!(DeliverableSpecKey::parse(canon.as_str()).unwrap(), k);
        assert_eq!(DeliverableSpecKey::parse(canon.legacy_alias()).unwrap(), k);
    }
}

#[tokio::test]
async fn it_17_9_03_docx_intake_cas_upload_and_zip_bomb_xxe_guards() {
    let (_dir, state, project_id, session_token) = setup_test_state();
    let app = build_router(state.clone());

    let valid_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Tallyn Series A Deck</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Revenue Metrics</w:t></w:r></w:p>
        <w:p><w:r><w:t>ARR grew 3.2x YoY<script>evil()</script> cleanly.</w:t></w:r></w:p>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Quarter</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ARR</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>Q4</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>$4.2M</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body>
    </w:document>"#;
    let valid_docx = build_docx_bytes(valid_xml, &[]);
    let valid_b64 = base64::engine::general_purpose::STANDARD.encode(&valid_docx);

    // 1. Upload .docx to CAS endpoint via full router
    let sid = Uuid::new_v4().to_string();
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, created_at, updated_at)
             VALUES (?1, 'tenant-17-9', ?2, 'Pitch Session', 1000, 1000)",
            params![sid, project_id],
        )
        .unwrap();
    }
    let cas_req = Request::builder()
        .method("POST")
        .uri(format!(
            "/api/v1/cas/upload?sessionId={sid}&projectId={project_id}&filename=series-a.docx"
        ))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .header(
            "content-type",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
        .body(Body::from(valid_docx.clone()))
        .unwrap();
    let cas_resp = app.clone().oneshot(cas_req).await.expect("cas upload");
    assert_eq!(cas_resp.status(), StatusCode::CREATED);
    let cas_json: Value =
        serde_json::from_slice(&cas_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(cas_json["fileExt"], "docx");
    let att_id = cas_json["id"].as_str().unwrap().to_string();

    // 2. Parse via attachmentId
    let deliv_app = deliverables_router().with_state(state.clone());
    let (st_att, res_att) = send_json(
        deliv_app.clone(),
        "POST",
        "/api/v1/materials/docx-intake",
        editor_principal(),
        Some(serde_json::json!({
            "projectId": project_id,
            "attachmentId": att_id,
        })),
    )
    .await;
    assert_eq!(st_att, StatusCode::OK, "res={res_att}");
    assert_eq!(res_att["data"]["title"], "Tallyn Series A Deck");
    assert_eq!(
        res_att["data"]["sections"][1]["paragraphs"][0],
        "ARR grew 3.2x YoY cleanly."
    );
    assert_eq!(res_att["data"]["extractedTables"][0]["rows"][0][1], "$4.2M");
    assert_eq!(res_att["data"]["casAttachmentId"], att_id);

    // 3. Reject XXE DOCTYPE
    let xxe_docx = build_docx_bytes(
        r#"<?xml version="1.0"?><!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><w:document><w:body/></w:document>"#,
        &[],
    );
    let (st_xxe, res_xxe) = send_json(
        deliv_app.clone(),
        "POST",
        "/api/v1/materials/docx-intake",
        editor_principal(),
        Some(serde_json::json!({
            "bytesBase64": base64::engine::general_purpose::STANDARD.encode(&xxe_docx),
        })),
    )
    .await;
    assert_eq!(st_xxe, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(res_xxe["error"]["code"], "DOCX_XML_SECURITY_REJECTED");

    // 4. Reject zip bomb (> 10MB word/document.xml)
    let huge_xml = format!(
        r#"<w:document><w:body><w:p><w:r><w:t>{}</w:t></w:r></w:p></w:body></w:document>"#,
        "Z".repeat(MAX_DOCX_DOCUMENT_XML_BYTES + 2048)
    );
    let bomb_docx = build_docx_bytes(&huge_xml, &[]);
    let (st_bomb, res_bomb) = send_json(
        deliv_app.clone(),
        "POST",
        "/api/v1/materials/docx-intake",
        editor_principal(),
        Some(serde_json::json!({
            "bytesBase64": base64::engine::general_purpose::STANDARD.encode(&bomb_docx),
        })),
    )
    .await;
    assert_eq!(st_bomb, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(res_bomb["error"]["code"], "DOCX_ARCHIVE_LIMIT_EXCEEDED");

    // Suppress unused warning
    assert!(!valid_b64.is_empty());
}

#[tokio::test]
async fn it_17_9_04_multi_deck_occ_isolation_and_sync_blueprint_roundtrip() {
    let (dir, state, project_id, _) = setup_test_state();
    let app = deliverables_router().with_state(state.clone());

    // Create Deck #1 and Deck #2 in the same project
    let (st1, d1) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "deck",
            "slug": "series-a-pitch",
            "title": "Series A Pitch",
            "audience": "Venture Investors",
            "goal": "Raise $12M Series A",
            "sessionMode": "new_clean"
        })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK, "d1={d1}");
    let cap1 = d1["data"]["capsule"]["id"].as_str().unwrap().to_string();
    let deck1 = d1["data"]["capsule"]["deckId"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(d1["data"]["createdSessionId"].as_str().is_some());

    let (st2, d2) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "deck",
            "slug": "q4-board-review",
            "title": "Q4 Board Review",
            "audience": "Board of Directors",
            "goal": "Review Q4 ARR & Q1 hiring",
            "sessionMode": "new_carryover",
            "carryoverSummary": "Reuse Series A color tokens only"
        })),
    )
    .await;
    assert_eq!(st2, StatusCode::OK, "d2={d2}");
    let cap2 = d2["data"]["capsule"]["id"].as_str().unwrap().to_string();
    let deck2 = d2["data"]["capsule"]["deckId"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(cap1, cap2);
    assert_ne!(deck1, deck2);

    // Stale OCC PUT on Deck #1 -> 409 SPEC_REVISION_CONFLICT
    let (st_occ, err_occ) = send_json(
        app.clone(),
        "PUT",
        &format!("/api/v1/projects/{project_id}/deliverables/{cap1}/specs/BLUEPRINT.md"),
        editor_principal(),
        Some(serde_json::json!({
            "contentMarkdown": "# stale",
            "expectedRevision": 99
        })),
    )
    .await;
    assert_eq!(st_occ, StatusCode::CONFLICT);
    assert_eq!(err_occ["error"]["code"], "SPEC_REVISION_CONFLICT");

    // Sync HTML -> BLUEPRINT on Deck #1
    let (st_sync1, sync1) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables/{cap1}/sync-blueprint"),
        editor_principal(),
        Some(serde_json::json!({
            "direction": "html_to_blueprint",
            "expectedRevision": 1,
            "slides": [
                {
                    "slideId": "SLD-01",
                    "heading": "Series A: $4.2M ARR Milestone",
                    "kpis": ["$4.2M ARR", "142% NRR"],
                    "speakerNotes": "Emphasize enterprise expansion"
                },
                {
                    "slideId": "SLD-02",
                    "heading": "Competitive Moat",
                    "kpis": ["3.2x Win Rate"],
                    "speakerNotes": "Contrast vs legacy CRM"
                }
            ]
        })),
    )
    .await;
    assert_eq!(st_sync1, StatusCode::OK, "sync1={sync1}");
    assert_eq!(sync1["data"]["blueprintRevision"], 2);
    assert!(sync1["data"]["blueprintMarkdown"]
        .as_str()
        .unwrap()
        .contains("Series A: $4.2M ARR Milestone"));

    // Sync BLUEPRINT -> HTML on Deck #1 updates Deck #1 slides without touching Deck #2
    let (st_sync2, sync2) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables/{cap1}/sync-blueprint"),
        editor_principal(),
        Some(serde_json::json!({
            "direction": "blueprint_to_html",
            "expectedRevision": 2
        })),
    )
    .await;
    assert_eq!(st_sync2, StatusCode::OK, "sync2={sync2}");
    assert_eq!(sync2["data"]["syncedSlideCount"], 2);

    // Verify Deck #2 remains untouched at revision 1
    let (st_get2, get2) = send_json(
        app.clone(),
        "GET",
        &format!("/api/v1/projects/{project_id}/deliverables/{cap2}/specs/BLUEPRINT.md"),
        editor_principal(),
        None,
    )
    .await;
    assert_eq!(st_get2, StatusCode::OK);
    assert_eq!(get2["data"]["spec"]["revision"], 1);
    assert!(!get2["data"]["spec"]["contentMarkdown"]
        .as_str()
        .unwrap()
        .contains("Series A: $4.2M ARR Milestone"));

    // Verify deck_slides received a valid 30-char Crockford ULID matching `^SLD-[0-9A-HJKMNP-TV-Z]{26}$`
    {
        let conn = state.registry.pool().connection().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT slide_uid FROM deck_slides WHERE deck_id = ?1 ORDER BY slide_index ASC",
            )
            .unwrap();
        let uids: Vec<String> = stmt
            .query_map(rusqlite::params![deck1], |r| r.get(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert_eq!(uids.len(), 2);
        for uid in &uids {
            assert!(
                presentation_cms::is_valid_slide_uid(uid),
                "Invalid slide_uid format '{uid}' (must match 30-char Crockford ULID)"
            );
        }
    }

    // Verify artifact.json on disk
    assert!(dir
        .path()
        .join(".cowok-design/deliverables/decks/series-a-pitch/artifact.json")
        .is_file());
    assert!(dir
        .path()
        .join(".cowok-design/deliverables/decks/q4-board-review/BLUEPRINT.md")
        .is_file());
}

#[tokio::test]
async fn it_17_9_05_pattern_collect_promote_deck_compiler_r33_and_demote() {
    let (dir, state, project_id, _) = setup_test_state();
    let app = deliverables_router().with_state(state.clone());

    // Create a Deck capsule and a Website capsule
    let (_, deck_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "deck",
            "slug": "investor-deck",
            "title": "Investor Deck",
            "sessionMode": "new_clean"
        })),
    )
    .await;
    let deck_cap_id = deck_res["data"]["capsule"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, web_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "website",
            "slug": "marketing-site",
            "title": "Marketing Site",
            "sessionMode": "new_clean"
        })),
    )
    .await;
    let web_cap_id = web_res["data"]["capsule"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // 1. Collect as reference -> zero mandatory R33 enforcement
    let (st_col, _) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/patterns/collect"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceCapsuleId": deck_cap_id,
            "patternSlug": "kpi-card-glass",
            "title": "KPI Card Glass",
            "kindCategory": "component",
            "appliesTo": ["deck"],
            "specExcerpt": "Use data-cowok-pattern=\"kpi-card-glass\" on KPI summary tiles."
        })),
    )
    .await;
    assert_eq!(st_col, StatusCode::OK);

    {
        let mut conn = state.registry.pool().connection().unwrap();
        let c_deck_ref = SpecConstraintCompiler::compile_from_capsule_specs(
            &mut conn,
            dir.path(),
            "tenant-17-9",
            &project_id,
            &deck_cap_id,
            Vec::new(),
            1000,
        )
        .unwrap();
        assert!(c_deck_ref.promoted_patterns.is_empty());
        // Deck R36 has zero required App 4-substates
        assert!(c_deck_ref.required_view_states.is_empty());
        let r36 = c_deck_ref
            .rules
            .iter()
            .find(|r| r.rule_code == "R36")
            .unwrap();
        assert_eq!(r36.effective_severity, ConstraintSeverity::Info);
    }

    // 2. Promote pattern scoped strictly to `deck` -> Deck R33 enforces it, Website R33 unaffected!
    let (st_prom, prom_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/patterns/promote"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceCapsuleId": deck_cap_id,
            "patternSlug": "kpi-card-glass",
            "title": "KPI Card Glass",
            "kindCategory": "component",
            "scopeType": "kind",
            "appliesTo": ["deck"],
            "specExcerpt": "Mandatory KPI glass card for investor decks."
        })),
    )
    .await;
    assert_eq!(st_prom, StatusCode::OK);
    let pat_md = prom_res["data"]["patternLibraryMarkdown"].as_str().unwrap();
    assert!(pat_md.contains("## Promoted Standards (Mandatory)"));
    assert!(pat_md.contains("kpi-card-glass"));

    {
        let mut conn = state.registry.pool().connection().unwrap();
        let c_deck = SpecConstraintCompiler::compile_from_capsule_specs(
            &mut conn,
            dir.path(),
            "tenant-17-9",
            &project_id,
            &deck_cap_id,
            Vec::new(),
            2000,
        )
        .unwrap();
        assert_eq!(c_deck.promoted_patterns.len(), 1);
        assert_eq!(c_deck.promoted_patterns[0].pattern_slug, "kpi-card-glass");
        let r33_deck = c_deck.rules.iter().find(|r| r.rule_code == "R33").unwrap();
        assert_eq!(r33_deck.effective_severity, ConstraintSeverity::Blocker);

        // Website is unaffected by deck-scoped promoted pattern!
        let c_web = SpecConstraintCompiler::compile_from_capsule_specs(
            &mut conn,
            dir.path(),
            "tenant-17-9",
            &project_id,
            &web_cap_id,
            Vec::new(),
            2000,
        )
        .unwrap();
        assert!(c_web.promoted_patterns.is_empty());

        // Visual QC enforces promoted pattern on Deck HTML when missing, and ignores App 4-substates
        let deck_qc_contract: SpecCompiledQcContract =
            serde_json::from_str(&c_deck.to_qc_constraints_json()).unwrap();
        let (_issues, verdicts) = evaluate_layer2_spec_compiled_rules(
            "<html><body><h1>Slide 1</h1></body></html>",
            "SLD-01",
            &deck_qc_contract,
            1280,
        );
        assert!(verdicts
            .iter()
            .any(|v| v.rule_code == "R33" && v.status == DynamicRuleStatus::Blocker));
        assert!(verdicts
            .iter()
            .any(|v| v.rule_code == "R36" && v.status == DynamicRuleStatus::Pass));
    }

    // 3. Collect again on already-promoted slug -> Zero Auto-Promote / Zero Auto-Demote preserves promoted state
    let (st_col2, col2_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/patterns/collect"),
        editor_principal(),
        Some(serde_json::json!({
            "sourceCapsuleId": deck_cap_id,
            "patternSlug": "kpi-card-glass",
            "title": "KPI Card Glass",
            "kindCategory": "component",
            "appliesTo": ["all"],
            "specExcerpt": "Attempt collect over already-promoted slug."
        })),
    )
    .await;
    assert_eq!(st_col2, StatusCode::OK);
    assert_eq!(col2_res["data"]["entry"]["enforcement"], "promoted");

    // 4. Demote back to reference -> Deck R33 promoted pattern enforcement cleared
    let (st_dem, dem_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/patterns/demote"),
        editor_principal(),
        Some(serde_json::json!({
            "patternSlug": "kpi-card-glass",
            "targetEnforcement": "reference"
        })),
    )
    .await;
    assert_eq!(st_dem, StatusCode::OK);
    assert!(dem_res["data"]["patternLibraryMarkdown"]
        .as_str()
        .unwrap()
        .contains("## Collected Reference Library (Advisory)"));

    {
        let mut conn = state.registry.pool().connection().unwrap();
        let c_deck_after = SpecConstraintCompiler::compile_from_capsule_specs(
            &mut conn,
            dir.path(),
            "tenant-17-9",
            &project_id,
            &deck_cap_id,
            Vec::new(),
            3000,
        )
        .unwrap();
        assert!(c_deck_after.promoted_patterns.is_empty());
    }
}

#[tokio::test]
async fn it_17_9_06_three_tier_sync_refactor_and_single_capsule_split_export() {
    let (_dir, state, project_id, session_token) = setup_test_state();
    let app = deliverables_router().with_state(state.clone());

    let (_, cap1_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "deck",
            "slug": "deck-alpha",
            "title": "Deck Alpha",
            "sessionMode": "new_clean"
        })),
    )
    .await;
    let cap1 = cap1_res["data"]["capsule"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, _cap2_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "website",
            "slug": "site-beta",
            "title": "Site Beta",
            "sessionMode": "new_clean"
        })),
    )
    .await;

    // 3-tier project_sync_refactor (`local | reference | promoted` + `applies_to`)
    let screens = vec![ProjectSyncScreenInput {
        screen_id: "scr-1".to_string(),
        screen_title: "Slide 1".to_string(),
        ast_revision: 1,
        html:
            r#"<html><body><div data-ff-id="kpi-1" data-cowok-role="kpi">4.2M</div></body></html>"#
                .to_string(),
        locked_ff_ids: Vec::new(),
    }];
    let changes = vec![
        PendingSyncChange {
            item_id: "item-ref".to_string(),
            category: SyncChangeCategory::MotionOrMicroFx,
            selector_role: "kpi".to_string(),
            before_value: "none".to_string(),
            after_value: "shimmer".to_string(),
            patch_payload: serde_json::json!({ "dataAttrs": { "data-cowok-micro": "shimmer" } }),
        },
        PendingSyncChange {
            item_id: "item-local".to_string(),
            category: SyncChangeCategory::ColorTokens,
            selector_role: "kpi".to_string(),
            before_value: "#111".to_string(),
            after_value: "#0F766E".to_string(),
            patch_payload: serde_json::json!({ "color": "#0F766E" }),
        },
    ];
    let sync_res = execute_project_sync(
        &html_forge::ExecuteProjectSyncInput {
            project_id: project_id.clone(),
            source_screen_id: "scr-1".to_string(),
            source_ff_id: "kpi-1".to_string(),
            current_spec_revision: 1,
            expected_spec_revision: 1,
            screen_ast_revisions: BTreeMap::new(),
            pending_changes: changes,
            checked_item_ids: Vec::new(),
            unchecked_local_item_ids: Vec::new(),
            item_decisions: vec![
                SyncItemDecision {
                    item_id: "item-ref".to_string(),
                    tier: SyncDecisionTier::Reference,
                    applies_to: vec!["deck".to_string()],
                },
                SyncItemDecision {
                    item_id: "item-local".to_string(),
                    tier: SyncDecisionTier::Local,
                    applies_to: vec!["deck".to_string()],
                },
            ],
            local_waiver_note: None,
        },
        &screens,
        &NoopSpecCompilerHook,
    )
    .expect("3-tier sync");
    assert_eq!(sync_res.reference_only_count, 1);
    assert_eq!(sync_res.local_only_count, 1);
    assert_eq!(sync_res.pattern_library_updates[0].enforcement, "reference");
    assert_eq!(sync_res.pattern_library_updates[0].applies_to, vec!["deck"]);

    // Single-deliverable split export scopes ONLY to `cap1` (`deck-alpha`) and excludes `site-beta`
    let full_app = build_router(state.clone());
    let exp_req = Request::builder()
        .method("POST")
        .uri("/api/v1/export/developer-handoff")
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&serde_json::json!({
                "projectId": project_id,
                "capsuleId": cap1,
                "projectName": "Deck Alpha Export",
                "overrideQcWarning": true
            }))
            .unwrap(),
        ))
        .unwrap();
    let exp_resp = full_app.oneshot(exp_req).await.expect("handoff");
    let st_exp = exp_resp.status();
    let exp_raw = exp_resp.into_body().collect().await.unwrap().to_bytes();
    let exp_json: Value = serde_json::from_slice(&exp_raw).unwrap_or(Value::Null);
    assert_eq!(st_exp, StatusCode::OK, "exp={exp_json}");
    let paths: Vec<String> = exp_json["data"]["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap().to_string())
        .collect();
    assert!(paths
        .iter()
        .any(|p| p.contains("decks/deck-alpha/BLUEPRINT.md")));
    assert!(!paths.iter().any(|p| p.contains("site-beta")));
}

#[tokio::test]
async fn it_17_9_07_deck_deliverable_stages_valid_slides_for_get_decks_and_prunes_trailing_slides()
{
    let (dir, state, project_id, session_token) = setup_test_state();
    let app = deliverables_router().with_state(state.clone());

    // 1. Create a deck deliverable -> staged hero_cover slide on disk
    let (st_create, cap_res) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables"),
        editor_principal(),
        Some(serde_json::json!({
            "kind": "deck",
            "slug": "investor-round-a",
            "title": "Investor Round A",
            "goal": "Raise $12M Series A",
            "sessionMode": "new_clean"
        })),
    )
    .await;
    assert_eq!(st_create, StatusCode::OK, "create={cap_res}");
    let capsule_id = cap_res["data"]["capsule"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let deck_id = cap_res["data"]["capsule"]["deckId"]
        .as_str()
        .unwrap()
        .to_string();

    // 2. GET /api/v1/projects/{project_id}/decks returns 200 OK (no 422 E_DECK_ARTIFACT_MISSING)
    let full_app = build_router(state.clone());
    let decks_req1 = Request::builder()
        .method("GET")
        .uri(format!("/api/v1/projects/{project_id}/decks"))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .body(Body::empty())
        .unwrap();
    let decks_resp1 = full_app
        .clone()
        .oneshot(decks_req1)
        .await
        .expect("get decks 1");
    let st_decks1 = decks_resp1.status();
    let raw1 = decks_resp1.into_body().collect().await.unwrap().to_bytes();
    let decks_json1: Value = serde_json::from_slice(&raw1).unwrap_or(Value::Null);
    assert_eq!(st_decks1, StatusCode::OK, "decks1={decks_json1}");
    let deck_list1 = decks_json1["decks"].as_array().unwrap();
    assert_eq!(deck_list1.len(), 1);
    assert_eq!(deck_list1[0]["slides"][0]["layoutKind"], "hero_cover");
    let init_html_rel = deck_list1[0]["slides"][0]["htmlPath"].as_str().unwrap();
    assert!(dir.path().join(init_html_rel).exists());
    let init_slide_uid = deck_list1[0]["slides"][0]["slideUid"].as_str().unwrap();

    // 2b. GET /api/v1/projects/{project_id}/decks/{deck_id}/slides/{slide_uid}/slots returns valid CmsSlotKind variants
    let slots_req1 = Request::builder()
        .method("GET")
        .uri(format!(
            "/api/v1/projects/{project_id}/decks/{deck_id}/slides/{init_slide_uid}/slots"
        ))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .body(Body::empty())
        .unwrap();
    let slots_resp1 = full_app
        .clone()
        .oneshot(slots_req1)
        .await
        .expect("get slots 1");
    assert_eq!(slots_resp1.status(), StatusCode::OK);
    let slots_json1: Value =
        serde_json::from_slice(&slots_resp1.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    let slots1 = slots_json1["slots"].as_array().unwrap();
    assert!(slots1.len() >= 4);
    for slot in slots1 {
        let sk = slot["slotKind"].as_str().unwrap();
        assert!(
            matches!(
                sk,
                "text" | "heading" | "metric" | "bullet" | "image" | "color" | "chart_json"
            ),
            "unexpected slotKind '{sk}'"
        );
    }

    // 3. Put 3 slides in BLUEPRINT.md -> sync blueprint_to_html -> 3 valid slides on GET /decks
    let bp3 = "# BLUEPRINT — Investor Round A\n\n\
## Storyboard & Narrative\n\n\
### SLD-01: Opening Hook\n- **Speaker Notes:** Problem framing\n\n\
### SLD-02: Market Shift\n- **Speaker Notes:** Why now\n\n\
### SLD-03: Traction Engine\n- **Speaker Notes:** 3x YoY ARR\n";
    let (st_put1, _) = send_json(
        app.clone(),
        "PUT",
        &format!("/api/v1/projects/{project_id}/deliverables/{capsule_id}/specs/BLUEPRINT.md"),
        editor_principal(),
        Some(serde_json::json!({ "expectedRevision": 1, "contentMarkdown": bp3 })),
    )
    .await;
    assert_eq!(st_put1, StatusCode::OK);

    let (st_sync3, sync3_json) = send_json(
        app.clone(),
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables/{capsule_id}/sync-blueprint"),
        editor_principal(),
        Some(serde_json::json!({ "direction": "blueprint_to_html", "expectedRevision": 2 })),
    )
    .await;
    assert_eq!(st_sync3, StatusCode::OK, "sync3={sync3_json}");
    assert_eq!(sync3_json["data"]["syncedSlideCount"], 3);

    let decks_req2 = Request::builder()
        .method("GET")
        .uri(format!("/api/v1/projects/{project_id}/decks"))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .body(Body::empty())
        .unwrap();
    let decks_resp2 = full_app
        .clone()
        .oneshot(decks_req2)
        .await
        .expect("get decks 2");
    assert_eq!(decks_resp2.status(), StatusCode::OK);
    let decks_json2: Value =
        serde_json::from_slice(&decks_resp2.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    let slides2 = decks_json2["decks"][0]["slides"].as_array().unwrap();
    assert_eq!(slides2.len(), 3);
    assert_eq!(slides2[0]["layoutKind"], "hero_cover");
    assert_eq!(slides2[1]["layoutKind"], "split_comparison");
    assert_eq!(slides2[2]["layoutKind"], "split_comparison");
    assert!(!dir.path().join(init_html_rel).exists());
    let synced_slide2_uid = slides2[1]["slideUid"].as_str().unwrap();
    let slots_req2 = Request::builder()
        .method("GET")
        .uri(format!(
            "/api/v1/projects/{project_id}/decks/{deck_id}/slides/{synced_slide2_uid}/slots"
        ))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .body(Body::empty())
        .unwrap();
    let slots_resp2 = full_app
        .clone()
        .oneshot(slots_req2)
        .await
        .expect("get slots 2");
    assert_eq!(slots_resp2.status(), StatusCode::OK);
    let slots_json2: Value =
        serde_json::from_slice(&slots_resp2.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    for slot in slots_json2["slots"].as_array().unwrap() {
        let sk = slot["slotKind"].as_str().unwrap();
        assert!(
            matches!(sk, "text" | "heading" | "metric"),
            "unexpected slotKind '{sk}'"
        );
    }
    let removed_slide_path = slides2[2]["htmlPath"].as_str().unwrap().to_string();

    // 4. Shrink BLUEPRINT.md to 2 slides -> trailing 3rd slide pruned in DB and on disk
    let bp2 = "# BLUEPRINT — Investor Round A\n\n\
## Storyboard & Narrative\n\n\
### SLD-01: Opening Hook\n- **Speaker Notes:** Problem framing\n\n\
### SLD-02: Traction & Ask\n- **Speaker Notes:** Consolidated slide\n";
    let (st_put2, _) = send_json(
        app.clone(),
        "PUT",
        &format!("/api/v1/projects/{project_id}/deliverables/{capsule_id}/specs/BLUEPRINT.md"),
        editor_principal(),
        Some(serde_json::json!({ "expectedRevision": 2, "contentMarkdown": bp2 })),
    )
    .await;
    assert_eq!(st_put2, StatusCode::OK);

    let (st_sync2, sync2_json) = send_json(
        app,
        "POST",
        &format!("/api/v1/projects/{project_id}/deliverables/{capsule_id}/sync-blueprint"),
        editor_principal(),
        Some(serde_json::json!({ "direction": "blueprint_to_html", "expectedRevision": 3 })),
    )
    .await;
    assert_eq!(st_sync2, StatusCode::OK, "sync2={sync2_json}");
    assert_eq!(sync2_json["data"]["syncedSlideCount"], 2);
    assert!(!dir.path().join(&removed_slide_path).exists());

    let conn = state.registry.pool().connection().unwrap();
    let slide_count_db: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM deck_slides WHERE deck_id = ?1",
            params![deck_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(slide_count_db, 2);

    let decks_req3 = Request::builder()
        .method("GET")
        .uri(format!("/api/v1/projects/{project_id}/decks"))
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", &session_token)
        .body(Body::empty())
        .unwrap();
    let decks_resp3 = full_app.oneshot(decks_req3).await.expect("get decks 3");
    assert_eq!(decks_resp3.status(), StatusCode::OK);
    let decks_json3: Value =
        serde_json::from_slice(&decks_resp3.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    assert_eq!(
        decks_json3["decks"][0]["slides"].as_array().unwrap().len(),
        2
    );
}

#[tokio::test]
async fn p0_a1_p1_a7_capsule_session_without_entry_kind_and_cross_project_rejection() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join(".cowok-design/p0-a1.db");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, dir.path())).expect("wal");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg.clone(), "127.0.0.1".into(), 4170));

    let tok_a = format!("sess-p0a1-a-{}", Uuid::new_v4());
    state.auth.insert_session(
        tok_a.clone(),
        harness_daemon::daemon_auth::FlowPrincipal {
            tenant_id: "tenant-a".into(),
            user_id: "editor-a".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );

    let now_ms = Utc::now().timestamp_millis();
    {
        let conn = reg.pool().connection().expect("conn");
        for (pid, tenant, slug) in [
            ("proj-a", "tenant-a", "proj-a"),
            ("proj-b", "tenant-a", "proj-b"),
            ("proj-c", "tenant-b", "proj-c"),
        ] {
            let ws_root = dir.path().join(pid);
            std::fs::create_dir_all(&ws_root).expect("mkdir ws_root");
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?3, ?4, '', 'ACTIVE', ?5, ?5)",
                params![pid, tenant, slug, ws_root.to_string_lossy().as_ref(), now_ms],
            )
            .expect("seed project");
        }
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, session_scope, created_at, updated_at)
             VALUES ('sess-proj-b', 'tenant-a', 'proj-b', 'Proj B Session', 'project', ?1, ?1)",
            params![now_ms],
        )
        .expect("seed sess-proj-b");
        conn.execute(
            "INSERT INTO chat_sessions (id, tenant_id, project_id, title, session_scope, created_at, updated_at)
             VALUES ('sess-tenant-b', 'tenant-b', 'proj-c', 'Tenant B Session', 'project', ?1, ?1)",
            params![now_ms],
        )
        .expect("seed sess-tenant-b");
    }

    let router = harness_daemon::build_router((*state).clone());
    let call = |uri: String, payload: Value| {
        let r = router.clone();
        let tok = tok_a.clone();
        async move {
            let req = Request::builder()
                .method("POST")
                .uri(&uri)
                .header("host", "127.0.0.1:4170")
                .header("content-type", "application/json")
                .header("x-cowok-session-token", tok)
                .body(Body::from(serde_json::to_vec(&payload).unwrap()))
                .unwrap();
            let resp = r.oneshot(req).await.unwrap();
            let st = resp.status();
            let body: Value =
                serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes())
                    .unwrap_or(Value::Null);
            (st, body)
        }
    };

    // 1. new_clean and new_carryover succeed without nonexistent `entry_kind` column
    let (st_clean, body_clean) = call(
        "/api/v1/projects/proj-a/deliverables".into(),
        serde_json::json!({
            "kind": "website",
            "title": "Clean Launch Site",
            "sessionMode": "new_clean"
        }),
    )
    .await;
    assert_eq!(st_clean, StatusCode::OK, "new_clean={body_clean}");
    let created_sid = body_clean["data"]["createdSessionId"]
        .as_str()
        .expect("createdSessionId");
    let capsule_id = body_clean["data"]["capsule"]["id"]
        .as_str()
        .expect("capsule id");

    let (st_carry, body_carry) = call(
        "/api/v1/projects/proj-a/deliverables".into(),
        serde_json::json!({
            "kind": "app",
            "title": "Carryover App",
            "sessionMode": "new_carryover",
            "carryoverSummary": "Prior discovery decisions"
        }),
    )
    .await;
    assert_eq!(st_carry, StatusCode::OK, "new_carryover={body_carry}");
    let carry_sid = body_carry["data"]["createdSessionId"]
        .as_str()
        .expect("carry sid");

    {
        let conn = reg.pool().connection().expect("conn");
        let title_db: String = conn
            .query_row(
                "SELECT title FROM chat_sessions WHERE id = ?1",
                params![created_sid],
                |r| r.get(0),
            )
            .expect("created chat_session exists");
        assert!(!title_db.is_empty());
        let carry_msg: String = conn
            .query_row(
                "SELECT prose_markdown FROM chat_messages WHERE session_id = ?1",
                params![carry_sid],
                |r| r.get(0),
            )
            .expect("carryover message exists");
        assert!(carry_msg.contains("Prior discovery decisions"));
    }

    // 2. current_session rejects same-tenant wrong-project (404) & cross-tenant (403)
    let (st_wrong_proj, _) = call(
        "/api/v1/projects/proj-a/deliverables".into(),
        serde_json::json!({
            "kind": "website",
            "title": "Hijack B",
            "sessionMode": "current_session",
            "sessionId": "sess-proj-b"
        }),
    )
    .await;
    assert_eq!(st_wrong_proj, StatusCode::NOT_FOUND);

    let (st_cross_tenant, _) = call(
        "/api/v1/projects/proj-a/deliverables".into(),
        serde_json::json!({
            "kind": "website",
            "title": "Hijack C",
            "sessionMode": "current_session",
            "sessionId": "sess-tenant-b"
        }),
    )
    .await;
    assert_eq!(st_cross_tenant, StatusCode::FORBIDDEN);

    // 3. P1-A7: blueprint_to_html on non-deck capsule returns 422 instead of fake 200 OK no-op
    let (st_sync, _) = call(
        format!("/api/v1/projects/proj-a/deliverables/{capsule_id}/sync-blueprint"),
        serde_json::json!({ "direction": "blueprint_to_html" }),
    )
    .await;
    assert_eq!(st_sync, StatusCode::UNPROCESSABLE_ENTITY);

    // 4. Round 3 #3: DB decode/query error in handle_list_deliverables returns 500 instead of silent []
    {
        let conn = reg.pool().connection().expect("conn");
        conn.execute(
            "UPDATE deliverable_capsules SET source_attachment_ids_json = 'not-json-?not-fatal' WHERE id = ?1",
            params![capsule_id],
        )
        .ok();
        conn.execute_batch("DROP TABLE deliverable_capsules; CREATE TABLE deliverable_capsules (id TEXT PRIMARY KEY);")
            .expect("corrupt schema for error propagation test");
    }
    let list_req = Request::builder()
        .method("GET")
        .uri("/api/v1/projects/proj-a/deliverables")
        .header("host", "127.0.0.1:4170")
        .header("x-cowok-session-token", tok_a)
        .body(Body::empty())
        .unwrap();
    let list_resp = router.oneshot(list_req).await.unwrap();
    assert_eq!(list_resp.status(), StatusCode::INTERNAL_SERVER_ERROR);
}
