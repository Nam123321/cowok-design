// @implements Deterministic 9-Spec (4+5 Two-Tier) Lifecycle Evaluator (Static SQLite + Filesystem Evidence)
use std::collections::BTreeSet;
use std::path::Path;

use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::Response,
};
use domain::{CanonicalSpecKey, DeliverableKind, DeliverableSpecKey, ProjectSpecKey};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::deliverables::{
    extract_principal_strict, extract_request_id, json_err, json_ok, resolve_ws_root,
    verify_project_owned_by_tenant,
};
use super::DaemonAppState;
use crate::daemon_auth::{FlowPrincipal, VerifiedLegacyIngress};

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleStatusQuery {
    #[serde(default)]
    pub capsule_id: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleStageStatusDto {
    pub stage_id: String,
    pub tier_scope: String,
    pub status: String,
    pub present_count: usize,
    pub required_count: usize,
    pub present_specs: Vec<String>,
    pub missing_specs: Vec<String>,
    pub can_proceed: bool,
    pub inherited_from_project: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleStatusResponseData {
    pub project_id: String,
    pub capsule_id: Option<String>,
    pub kind: String,
    pub active_stage: String,
    pub total_present: usize,
    pub total_required: usize,
    pub qc_passed: bool,
    pub stages: Vec<LifecycleStageStatusDto>,
}

fn collect_present_specs_for_project(
    conn: &Connection,
    ws_root: &Path,
    tenant_id: &str,
    project_id: &str,
    capsule_id: Option<&str>,
    kind: DeliverableKind,
) -> (BTreeSet<String>, Option<(String, String)>, bool) {
    let mut present = BTreeSet::<String>::new();

    // 1. Coalesce V25 hidden_spec_documents (legacy 01..09 or unnumbered keys stored on project)
    if let Ok(mut stmt) = conn.prepare(
        "SELECT spec_key FROM hidden_spec_documents WHERE tenant_id = ?1 AND project_id = ?2 AND length(trim(content_markdown)) > 0",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| r.get::<_, String>(0)) {
            for key_res in rows.flatten() {
                if let Ok(canon) = CanonicalSpecKey::from_str_or_alias(&key_res) {
                    present.insert(canon.as_str().to_string());
                    if let Ok(p) = ProjectSpecKey::parse(canon.as_str()) {
                        present.insert(p.as_str().to_string());
                    } else if let Ok(d) = DeliverableSpecKey::parse(canon.as_str()) {
                        present.insert(d.as_str().to_string());
                    }
                }
            }
        }
    }

    // 2. Filesystem Tier-1 `.cowok-design/specs/*` (canonical 4 + 01..09 aliases)
    let specs_dir = ws_root.join(".cowok-design/specs");
    for pk in ProjectSpecKey::ALL {
        let canonical = pk.to_canonical();
        if specs_dir.join(pk.as_str()).is_file() || specs_dir.join(canonical.as_str()).is_file() {
            present.insert(pk.as_str().to_string());
        }
    }
    if capsule_id.is_none() {
        for dk in DeliverableSpecKey::ALL {
            let canonical = dk.to_canonical();
            if specs_dir.join(dk.as_str()).is_file() || specs_dir.join(canonical.as_str()).is_file()
            {
                present.insert(dk.as_str().to_string());
            }
        }
    }

    // 3. Resolve capsule (explicit or latest capsule matching requested kind)
    let resolved_capsule: Option<(String, String)> = if let Some(cid) =
        capsule_id.filter(|s| !s.trim().is_empty())
    {
        conn.query_row(
            "SELECT id, slug FROM deliverable_capsules WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![cid.trim(), tenant_id, project_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .unwrap_or(None)
    } else {
        conn.query_row(
            "SELECT id, slug FROM deliverable_capsules WHERE tenant_id = ?1 AND project_id = ?2 AND kind = ?3 ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id, project_id, kind.as_str()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .unwrap_or(None)
    };

    if let Some((ref cid, ref slug)) = resolved_capsule {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT spec_key FROM deliverable_spec_documents WHERE tenant_id = ?1 AND capsule_id = ?2 AND length(trim(content_markdown)) > 0",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, cid], |r| r.get::<_, String>(0)) {
                for raw in rows.flatten() {
                    if let Ok(dk) = DeliverableSpecKey::parse(&raw) {
                        present.insert(dk.as_str().to_string());
                    }
                }
            }
        }
        let capsule_dir = ws_root
            .join(".cowok-design/deliverables")
            .join(kind.dir_segment())
            .join(slug);
        for dk in DeliverableSpecKey::ALL {
            if capsule_dir.join(dk.as_str()).is_file() {
                present.insert(dk.as_str().to_string());
            }
        }
    }

    // 4. Visual QC latest PASS verdict
    let qc_passed = conn
        .query_row(
            "SELECT verdict FROM qc_gate_runs WHERE project_id = ?1 ORDER BY created_at DESC LIMIT 1",
            params![project_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .map(|v| v.eq_ignore_ascii_case("PASS"))
        .unwrap_or(false);

    (present, resolved_capsule, qc_passed)
}

fn evaluate_stage(
    stage_id: &str,
    tier_scope: &str,
    required_specs: &[&str],
    present: &BTreeSet<String>,
    inherited_from_project: bool,
    extra_done: bool,
) -> LifecycleStageStatusDto {
    let mut present_specs = Vec::new();
    let mut missing_specs = Vec::new();
    for &spec in required_specs {
        if present.contains(spec) {
            present_specs.push(spec.to_string());
        } else {
            missing_specs.push(spec.to_string());
        }
    }
    let required_count = required_specs.len();
    let mut present_count = present_specs.len();
    if extra_done && present_count == 0 && required_count > 0 {
        present_count = 1;
    }
    let status = if present_count >= required_count && required_count > 0 {
        "done"
    } else if present_count > 0 || extra_done {
        "partial"
    } else {
        "empty"
    };
    let can_proceed = present_count >= 1 || extra_done;

    LifecycleStageStatusDto {
        stage_id: stage_id.to_string(),
        tier_scope: tier_scope.to_string(),
        status: status.to_string(),
        present_count,
        required_count,
        present_specs,
        missing_specs,
        can_proceed,
        inherited_from_project,
    }
}

pub fn compute_lifecycle_status_in_conn(
    conn: &Connection,
    ws_root: &Path,
    tenant_id: &str,
    project_id: &str,
    capsule_id: Option<&str>,
    kind: DeliverableKind,
) -> LifecycleStatusResponseData {
    let (present, resolved_capsule, qc_passed) =
        collect_present_specs_for_project(conn, ws_root, tenant_id, project_id, capsule_id, kind);

    let has_capsule = resolved_capsule.is_some();
    let tier1_has_any = [
        "BRAND_IDENTITY.md",
        "DESIGN_TOKENS.md",
        "PATTERN_LIBRARY.md",
    ]
    .iter()
    .any(|k| present.contains(*k));

    let s1 = evaluate_stage(
        "sketch",
        "tier1+tier2",
        &["PROJECT_CONTEXT.md", "BLUEPRINT.md"],
        &present,
        false,
        false,
    );
    let s2 = evaluate_stage(
        "style",
        "tier1",
        &[
            "BRAND_IDENTITY.md",
            "DESIGN_TOKENS.md",
            "PATTERN_LIBRARY.md",
        ],
        &present,
        has_capsule && tier1_has_any,
        false,
    );
    let s3_specs: Vec<&str> =
        if kind == DeliverableKind::App || present.contains("DATA_CONTRACT.md") {
            vec![
                "SURFACE_SPECS.md",
                "DATA_CONTRACT.md",
                "CRAFT_AND_INTERACTION.md",
            ]
        } else {
            vec!["SURFACE_SPECS.md", "CRAFT_AND_INTERACTION.md"]
        };
    let s3 = evaluate_stage("polish", "tier2", &s3_specs, &present, false, false);
    let s4 = evaluate_stage(
        "verify",
        "tier2",
        &["QA_AND_BINDING.md"],
        &present,
        false,
        qc_passed,
    );

    let stages = vec![s1, s2, s3, s4];
    let total_present: usize = stages.iter().map(|s| s.present_specs.len()).sum();
    let total_required: usize = stages.iter().map(|s| s.required_count).sum();
    let active_stage = stages
        .iter()
        .rfind(|s| s.status != "empty")
        .map(|s| s.stage_id.clone())
        .unwrap_or_else(|| "sketch".to_string());

    LifecycleStatusResponseData {
        project_id: project_id.to_string(),
        capsule_id: resolved_capsule.map(|(id, _)| id),
        kind: kind.as_str().to_string(),
        active_stage,
        total_present,
        total_required,
        qc_passed,
        stages,
    }
}

pub async fn handle_get_lifecycle_status(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    Query(query): Query<LifecycleStatusQuery>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let kind = match query.kind.as_deref() {
        Some(raw) if !raw.trim().is_empty() => match DeliverableKind::parse(raw) {
            Ok(k) => k,
            Err(e) => {
                return json_err(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_DELIVERABLE_KIND",
                    e.to_string(),
                    Some("kind"),
                    None,
                    request_id,
                )
            }
        },
        _ => DeliverableKind::App,
    };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed acquiring SQLite connection: {e}"),
                None,
                None,
                request_id,
            )
        }
    };
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);
    let data = compute_lifecycle_status_in_conn(
        &conn,
        &ws_root,
        &principal.tenant_id,
        project_id.trim(),
        query.capsule_id.as_deref(),
        kind,
    );
    json_ok(data, request_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use rusqlite::params;
    use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
    use tempfile::TempDir;
    use uuid::Uuid;

    fn seed_db() -> (TempDir, SpecRegistry, String, String) {
        let dir = TempDir::new().expect("tempdir");
        let db = dir.path().join(".cowok-design/cowok-design.sqlite3");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db, dir.path())).expect("wal");
        let reg = SpecRegistry::new(pool);
        let pid = Uuid::new_v4().to_string();
        let tid = "tenant-lc".to_string();
        let now = Utc::now().timestamp_millis();
        let conn = reg.pool().connection().expect("conn");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Lifecycle Test', ?4, 'Brief', 'ACTIVE', ?5, ?5)",
            params![pid, tid, format!("lc-{}", &pid[..6]), dir.path().display().to_string(), now],
        ).expect("insert project");
        (dir, reg, tid, pid)
    }

    #[test]
    fn deterministic_empty_project_returns_all_empty_and_zero_specs() {
        let (dir, reg, tid, pid) = seed_db();
        let conn = reg.pool().connection().unwrap();
        let res = compute_lifecycle_status_in_conn(
            &conn,
            dir.path(),
            &tid,
            &pid,
            None,
            DeliverableKind::App,
        );
        assert_eq!(res.total_present, 0);
        assert_eq!(res.total_required, 9);
        assert!(res
            .stages
            .iter()
            .all(|s| s.status == "empty" && !s.can_proceed));
    }

    #[test]
    fn deterministic_partial_one_spec_unlocks_can_proceed_and_coalesces_aliases() {
        let (dir, reg, tid, pid) = seed_db();
        let conn = reg.pool().connection().unwrap();
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO hidden_spec_documents (id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at)
             VALUES (?1, ?2, ?3, '01_PRODUCT_BRIEF', 1, 'abc', '# Context', ?4)",
            params![Uuid::new_v4().to_string(), tid, pid, now],
        ).unwrap();
        let res = compute_lifecycle_status_in_conn(
            &conn,
            dir.path(),
            &tid,
            &pid,
            None,
            DeliverableKind::App,
        );
        let s1 = &res.stages[0];
        assert_eq!(s1.status, "partial");
        assert_eq!(s1.present_count, 1);
        assert_eq!(s1.required_count, 2);
        assert_eq!(s1.missing_specs, vec!["BLUEPRINT.md".to_string()]);
        assert!(s1.can_proceed);
    }

    #[test]
    fn deterministic_deck_omits_optional_data_contract_and_inherits_tier1() {
        let (dir, reg, tid, pid) = seed_db();
        let conn = reg.pool().connection().unwrap();
        let now = Utc::now().timestamp_millis();
        let cid = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO deliverable_capsules (id, tenant_id, project_id, kind, slug, title, html_relpath, blueprint_relpath, artifact_manifest_relpath, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'deck', 'q4-deck', 'Q4 Deck', 'deliverables/decks/q4-deck/index.html', 'deliverables/decks/q4-deck/BLUEPRINT.md', 'deliverables/decks/q4-deck/artifact.json', ?4, ?4)",
            params![cid, tid, pid, now],
        ).unwrap();
        let specs_dir = dir.path().join(".cowok-design/specs");
        std::fs::create_dir_all(&specs_dir).unwrap();
        std::fs::write(specs_dir.join("BRAND_IDENTITY.md"), "# Brand").unwrap();

        let res = compute_lifecycle_status_in_conn(
            &conn,
            dir.path(),
            &tid,
            &pid,
            Some(&cid),
            DeliverableKind::Deck,
        );
        assert_eq!(res.stages[1].stage_id, "style");
        assert!(res.stages[1].inherited_from_project);
        assert!(res.stages[1].can_proceed);
        assert_eq!(res.stages[2].stage_id, "polish");
        assert_eq!(res.stages[2].required_count, 2); // Deck without DATA_CONTRACT.md
        assert_eq!(res.total_required, 8);
    }
}
