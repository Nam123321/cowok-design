// @story 07.1
// @implements AC-01, AC-02, AC-03, AC-04
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::{
    body::Bytes,
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use chrono::Utc;
use constraint_engine::spec_compiler::SpecConstraintCompiler;
use domain::{CanonicalSpecKey, HarnessError};
use html_forge::visual_qc::{
    apply_agent_structural_patch, apply_deterministic_lint_fix, audit_e2e_flow_completeness,
    cdp_payload_to_runtime_error, compute_layout_sha1, discover_local_chromium_binary,
    has_interactive_controls_in_html, runtime_page_error_events_to_issues,
    BoundedDomExecutionProbe, CdpBreakerStatus, DeterministicLintFixResult,
    DomExecutionProbeResult, DomGeometryNode, DomProbeControlObservation, DynamicRuleVerdict,
    FlowAuditEdge, FlowAuditNode, FlowCompletenessReport, PooledCdpEvaluator, QcIssue, QcSeverity,
    QcTargetKind, QcVerdict, RuntimePageErrorEvent, VisualQcEvalInput, CANONICAL_APP_VIEWPORTS,
    DEFAULT_SSIM_PASS_THRESHOLD, MAX_AUTOFIX_ATTEMPTS,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spec_registry::retry_on_busy;
use uuid::Uuid;

use super::decision::execute_workflow_decision_cascade_and_audit;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::support_telemetry::{
    classify_visibility_bucket, record_harness_usage_events_nonblocking, HarnessSessionDiagDelta,
    HarnessUsageEventInput,
};
use super::DaemonAppState;
use crate::daemon_auth::{is_valid_superadmin_bearer, LegacyAuthKind, VerifiedLegacyIngress};

const MAX_BODY_BYTES: usize = 1024 * 1024;
const MAX_HTML_LEN: usize = 512 * 1024;

pub const V26_FALLBACK_DDL: &str =
    include_str!("../../../spec-registry/migrations/V26__story_07_1_qc_gate_runs.sql");

const INTERACTIVE_QC_CACHE_CAP: usize = 2048;

#[derive(Default)]
struct BoundedInteractiveQcCache {
    next_tick: u64,
    entries: HashMap<String, (u64, DomExecutionProbeResult)>,
}

impl BoundedInteractiveQcCache {
    fn insert(&mut self, key: String, val: DomExecutionProbeResult) {
        self.next_tick = self.next_tick.wrapping_add(1);
        let tick = self.next_tick;
        if !self.entries.contains_key(&key) && self.entries.len() >= INTERACTIVE_QC_CACHE_CAP {
            // Evict the oldest half by last-access tick instead of wiping the entire cache.
            let mut by_age: Vec<(u64, String)> = self
                .entries
                .iter()
                .map(|(k, (ts, _))| (*ts, k.clone()))
                .collect();
            by_age.sort_unstable_by_key(|(ts, _)| *ts);
            let evict_count = (self.entries.len() / 2).max(1);
            for (_, old_key) in by_age.into_iter().take(evict_count) {
                self.entries.remove(&old_key);
            }
        }
        self.entries.insert(key, (tick, val));
    }

    fn get(&mut self, key: &str) -> Option<DomExecutionProbeResult> {
        self.next_tick = self.next_tick.wrapping_add(1);
        let tick = self.next_tick;
        let entry = self.entries.get_mut(key)?;
        entry.0 = tick;
        Some(entry.1.clone())
    }
}

static SHARED_CDP_POOL: OnceLock<Arc<PooledCdpEvaluator>> = OnceLock::new();
static SHARED_INTERACTIVE_QC_CACHE: OnceLock<Mutex<BoundedInteractiveQcCache>> = OnceLock::new();

fn interactive_qc_cache() -> &'static Mutex<BoundedInteractiveQcCache> {
    SHARED_INTERACTIVE_QC_CACHE.get_or_init(|| Mutex::new(BoundedInteractiveQcCache::default()))
}

fn cache_interactive_qc_result(qc_run_id: &str, result: Option<&DomExecutionProbeResult>) {
    let Some(res) = result else {
        return;
    };
    if let Ok(mut guard) = interactive_qc_cache().lock() {
        guard.insert(qc_run_id.to_string(), res.clone());
    }
}

fn get_cached_interactive_qc_result(qc_run_id: &str) -> Option<DomExecutionProbeResult> {
    interactive_qc_cache()
        .lock()
        .ok()
        .and_then(|mut g| g.get(qc_run_id))
}

pub fn shared_cdp_evaluator() -> Arc<PooledCdpEvaluator> {
    Arc::clone(
        SHARED_CDP_POOL
            .get_or_init(|| Arc::new(PooledCdpEvaluator::new(discover_local_chromium_binary()))),
    )
}

pub fn ensure_v26_tables(conn: &rusqlite::Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(V26_FALLBACK_DDL)?;
    let (has_metrics_col, has_tenant_col): (bool, bool) = {
        let mut stmt = conn.prepare("PRAGMA table_info(qc_gate_runs)")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
        let cols: Vec<String> = rows.flatten().collect();
        (
            cols.iter().any(|name| name == "metrics_json"),
            cols.iter().any(|name| name == "tenant_id"),
        )
    };
    if !has_metrics_col {
        conn.execute(
            "ALTER TABLE qc_gate_runs ADD COLUMN metrics_json TEXT NOT NULL DEFAULT '{}'",
            [],
        )?;
    }
    if !has_tenant_col {
        conn.execute(
            "ALTER TABLE qc_gate_runs ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'local-default'",
            [],
        )?;
    }
    Ok(())
}

fn resolve_qc_project_tenant(
    conn: &rusqlite::Connection,
    project_id: &str,
) -> Result<String, String> {
    let trimmed_pid = project_id.trim();
    if trimmed_pid.is_empty() {
        return Err("PROJECT_NOT_FOUND: projectId must not be empty".to_string());
    }
    let tenant: Option<String> = conn
        .query_row(
            "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL LIMIT 1",
            params![trimmed_pid],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| format!("project tenant lookup failed: {e}"))?;
    let Some(raw_tenant) = tenant else {
        return Err(format!(
            "PROJECT_NOT_FOUND: project '{trimmed_pid}' not found"
        ));
    };
    let clean_tenant = raw_tenant.trim().to_string();
    if clean_tenant.is_empty() {
        return Err(format!(
            "PROJECT_TENANT_MISSING: project '{trimmed_pid}' has empty tenant_id"
        ));
    }
    Ok(clean_tenant)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedQcMetrics {
    #[serde(default)]
    effective_verdict: String,
    #[serde(default)]
    waived_rule_count: usize,
    #[serde(default)]
    dynamic_rule_verdicts: Vec<DynamicRuleVerdict>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    interactive_qc: Option<DomExecutionProbeResult>,
}

fn verdict_wire_str(verdict: QcVerdict) -> &'static str {
    match verdict {
        QcVerdict::Pass => "PASS",
        QcVerdict::PassWithUserWaiver => "PASS_WITH_USER_WAIVER",
        QcVerdict::Fail => "FAIL",
        QcVerdict::UnverifiedNoBrowser => "UNVERIFIED_NO_BROWSER",
    }
}

fn project_has_spec_or_waiver_inputs(
    conn: &rusqlite::Connection,
    workspace_root: &std::path::Path,
    tenant_id: &str,
    project_id: &str,
) -> bool {
    let canon_dir = workspace_root.join(".cowok-design").join("specs");
    let legacy_dir = workspace_root.join("product").join("specs");
    for spec_key in CanonicalSpecKey::ALL {
        let canon_file = canon_dir.join(spec_key.as_str());
        if std::fs::symlink_metadata(&canon_file)
            .is_ok_and(|m| !m.file_type().is_symlink() && m.file_type().is_file())
        {
            return true;
        }
        let legacy_file = legacy_dir.join(spec_key.legacy_alias());
        if std::fs::symlink_metadata(&legacy_file)
            .is_ok_and(|m| !m.file_type().is_symlink() && m.file_type().is_file())
        {
            return true;
        }
    }
    let has_hidden: bool = conn
        .query_row(
            "SELECT 1 FROM hidden_spec_documents WHERE tenant_id = ?1 AND project_id = ?2 LIMIT 1",
            params![tenant_id, project_id],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    if has_hidden {
        return true;
    }
    let has_assets: bool = conn
        .query_row(
            "SELECT 1 FROM project_brand_assets WHERE tenant_id = ?1 AND project_id = ?2 LIMIT 1",
            params![tenant_id, project_id],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    if has_assets {
        return true;
    }
    let has_waivers: bool = conn
        .query_row(
            "SELECT 1 FROM design_exception_waivers WHERE tenant_id = ?1 AND project_id = ?2 AND status = 'ACTIVE' LIMIT 1",
            params![tenant_id, project_id],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    has_waivers
}

fn load_or_compile_server_spec_contract_json(
    conn: &mut rusqlite::Connection,
    project_id: &str,
    target_kind: QcTargetKind,
    target_id: &str,
) -> Result<Option<String>, String> {
    let trimmed_pid = project_id.trim();
    if trimmed_pid.is_empty() {
        return Ok(None);
    }
    let proj_row: Option<(String, String)> = conn
        .query_row(
            "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![trimmed_pid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("lookup project for V43 contract failed: {e}"))?;
    let Some((tenant_id, workspace_root)) = proj_row else {
        return Ok(None);
    };
    super::brand_assets_ingest::ensure_v43_tables(conn)
        .map_err(|e| format!("ensure v43 tables failed: {e}"))?;

    let ws_path = std::path::PathBuf::from(workspace_root.trim());
    let trimmed_tid = target_id.trim();
    let target_deliverable_kind = match target_kind {
        QcTargetKind::PresentationSlide => Some(domain::DeliverableKind::Deck),
        QcTargetKind::AppScreen => Some(domain::DeliverableKind::App),
        QcTargetKind::FullFlow => None,
    };

    let mut capsule_id_opt: Option<String> = if !trimmed_tid.is_empty() {
        conn.query_row(
            "SELECT id FROM deliverable_capsules
             WHERE tenant_id = ?1 AND project_id = ?2
               AND (id = ?3 OR slug = ?3 OR html_relpath = ?3 OR deck_id = ?3)
             LIMIT 1",
            params![tenant_id, trimmed_pid, trimmed_tid],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None)
        .or_else(|| {
            conn.query_row(
                "SELECT d.capsule_id
                 FROM deck_slides s
                 JOIN presentation_decks d ON d.id = s.deck_id
                 JOIN projects p ON p.id = d.project_id
                 WHERE d.project_id = ?1 AND p.tenant_id = ?3 AND (s.slide_uid = ?2 OR s.id = ?2) AND d.capsule_id IS NOT NULL
                 LIMIT 1",
                params![trimmed_pid, trimmed_tid, tenant_id],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional()
            .unwrap_or(None)
            .flatten()
        })
    } else {
        None
    };

    if capsule_id_opt.is_none() {
        if let Some(dk) = target_deliverable_kind {
            capsule_id_opt = conn
                .query_row(
                    "SELECT id FROM deliverable_capsules WHERE tenant_id = ?1 AND project_id = ?2 AND kind = ?3 ORDER BY updated_at DESC LIMIT 1",
                    params![tenant_id, trimmed_pid, dk.as_str()],
                    |r| r.get(0),
                )
                .optional()
                .unwrap_or(None);
        }
    }

    if let Some(cid) = capsule_id_opt {
        if let Ok(contract) = SpecConstraintCompiler::compile_from_capsule_specs(
            conn,
            &ws_path,
            &tenant_id,
            trimmed_pid,
            &cid,
            Vec::new(),
            Utc::now().timestamp_millis(),
        ) {
            return Ok(Some(contract.to_qc_constraints_json()));
        }
    }

    let existing_json: Option<String> = conn
        .query_row(
            "SELECT compiled_contract_json
             FROM compiled_spec_constraints
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY compiled_at DESC
             LIMIT 1",
            params![tenant_id, trimmed_pid],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("query compiled_spec_constraints failed: {e}"))?;

    if let Some(raw) = existing_json {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && trimmed != "{}" {
            return Ok(Some(raw));
        }
    }

    if project_has_spec_or_waiver_inputs(conn, &ws_path, &tenant_id, trimmed_pid) {
        let contract = SpecConstraintCompiler::compile_from_specs(
            conn,
            &ws_path,
            &tenant_id,
            trimmed_pid,
            Vec::new(),
            Utc::now().timestamp_millis(),
        )
        .map_err(|e| format!("on-the-fly SpecConstraintCompiler failed: {e}"))?;
        return Ok(Some(contract.to_qc_constraints_json()));
    }
    Ok(None)
}

fn merge_server_contract_into_constraints_json(
    caller_constraints_json: &str,
    server_contract_json: &str,
) -> String {
    let mut merged = serde_json::from_str::<serde_json::Value>(caller_constraints_json)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let Some(server_obj) = serde_json::from_str::<serde_json::Value>(server_contract_json)
        .ok()
        .and_then(|v| v.as_object().cloned())
    else {
        return caller_constraints_json.to_string();
    };

    for key in [
        "declaredModes",
        "activeWaivers",
        "activeWaiversSha256",
        "rules",
        "requiredViewStates",
        "requiredDataFields",
        "semanticTokenContract",
        "lockedReceipts",
        "assetVariantMatrix",
        "interactionContract",
        "promotedPatterns",
        "deliverableKind",
        "capsuleId",
        "hasChartDatasets",
    ] {
        if let Some(val) = server_obj.get(key) {
            merged.insert(key.to_string(), val.clone());
        }
    }
    if !merged.contains_key("requiredDataFields") {
        if let Some(fields) = server_obj
            .get("interactionContract")
            .and_then(|ic| ic.get("requiredDataFields"))
        {
            merged.insert("requiredDataFields".to_string(), fields.clone());
        }
    }
    serde_json::Value::Object(merged).to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QcRunRequest {
    pub project_id: String,
    #[serde(default = "default_target_kind")]
    pub target_kind: QcTargetKind,
    pub target_id: String,
    #[serde(default)]
    pub html: String,
    #[serde(default = "default_constraints_json")]
    pub constraints_json: String,
    #[serde(default = "default_viewports")]
    pub viewports: Vec<u32>,
    #[serde(default = "default_fixture_ref")]
    pub fixture_ref: String,
    #[serde(default)]
    pub geometry_nodes: Vec<DomGeometryNode>,
    #[serde(default)]
    pub flow_nodes: Vec<FlowAuditNode>,
    #[serde(default)]
    pub flow_edges: Vec<FlowAuditEdge>,
    #[serde(default)]
    pub reference_rgba: Option<Vec<u8>>,
    #[serde(default)]
    pub candidate_rgba: Option<Vec<u8>>,
    #[serde(default)]
    pub frame_width: u32,
    #[serde(default)]
    pub frame_height: u32,
    #[serde(default = "default_ssim_threshold")]
    pub ssim_threshold: f64,
    #[serde(default)]
    pub force_refresh: bool,
    #[serde(default)]
    pub force_no_browser: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QcRunHttpPayload {
    pub project_id: String,
    #[serde(default = "default_target_kind")]
    pub target_kind: QcTargetKind,
    pub target_id: String,
    #[serde(default)]
    pub html: String,
    #[serde(default = "default_constraints_json")]
    pub constraints_json: String,
    #[serde(default = "default_viewports")]
    pub viewports: Vec<u32>,
    #[serde(default = "default_fixture_ref")]
    pub fixture_ref: String,
    #[serde(default)]
    pub geometry_nodes: Vec<DomGeometryNode>,
    #[serde(default)]
    pub flow_nodes: Vec<FlowAuditNode>,
    #[serde(default)]
    pub flow_edges: Vec<FlowAuditEdge>,
    #[serde(default)]
    pub reference_rgba: Option<Vec<u8>>,
    #[serde(default)]
    pub candidate_rgba: Option<Vec<u8>>,
    #[serde(default)]
    pub frame_width: u32,
    #[serde(default)]
    pub frame_height: u32,
    #[serde(default = "default_ssim_threshold")]
    pub ssim_threshold: f64,
    #[serde(default)]
    pub force_refresh: bool,
    #[serde(default)]
    pub force_no_browser: bool,
    #[serde(default)]
    pub probe_reduced_motion: bool,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub runtime_errors: Vec<RuntimePageErrorEvent>,
    #[serde(default)]
    pub cdp_exceptions: Vec<serde_json::Value>,
}

/// Builds candidate list and verdict gate summary for QC audit so failing/unverified runs never log `PASS`.
fn build_qc_decision_candidates(
    p0_count: usize,
    p1_count: usize,
    verdict: QcVerdict,
) -> (bool, Vec<domain::decision::DecisionCandidate>) {
    let is_fail =
        p0_count > 0 || matches!(verdict, QcVerdict::Fail | QcVerdict::UnverifiedNoBrowser);
    let mut candidates = Vec::new();
    if !is_fail {
        candidates.push(domain::decision::DecisionCandidate {
            id: "PASS".to_string(),
            label: "PASS".to_string(),
            text: "QC gate passed with zero P0 regressions".to_string(),
            de_score_bps: 9_500,
        });
    }
    candidates.push(domain::decision::DecisionCandidate {
        id: "AUTO_FIX_LINT".to_string(),
        label: "AUTO_FIX_LINT".to_string(),
        text: "Deterministic lint self-healing pass for failed QC blocker".to_string(),
        de_score_bps: if p0_count > 0 || p1_count > 0 {
            8_500
        } else {
            2_000
        },
    });
    candidates.push(domain::decision::DecisionCandidate {
        id: "ESCALATE_HUMAN_ADVISOR".to_string(),
        label: "ESCALATE_HUMAN_ADVISOR".to_string(),
        text: "Escalate unresolved drift or P0 defect to human".to_string(),
        de_score_bps: if p0_count >= 3 { 9_000 } else { 1_500 },
    });
    (is_fail, candidates)
}

impl QcRunHttpPayload {
    fn into_parts(
        self,
    ) -> (
        QcRunRequest,
        bool,
        Vec<RuntimePageErrorEvent>,
        Vec<serde_json::Value>,
    ) {
        let raw_cdp_exceptions = self.cdp_exceptions;
        let mut runtime_errors = self.runtime_errors;
        for raw_cdp in &raw_cdp_exceptions {
            if let Some(ev) = cdp_payload_to_runtime_error(raw_cdp) {
                runtime_errors.push(ev);
            }
        }
        let req = QcRunRequest {
            project_id: self.project_id,
            target_kind: self.target_kind,
            target_id: self.target_id,
            html: self.html,
            constraints_json: self.constraints_json,
            viewports: self.viewports,
            fixture_ref: self.fixture_ref,
            geometry_nodes: self.geometry_nodes,
            flow_nodes: self.flow_nodes,
            flow_edges: self.flow_edges,
            reference_rgba: self.reference_rgba,
            candidate_rgba: self.candidate_rgba,
            frame_width: self.frame_width,
            frame_height: self.frame_height,
            ssim_threshold: self.ssim_threshold,
            force_refresh: self.force_refresh,
            force_no_browser: self.force_no_browser,
        };
        (
            req,
            self.probe_reduced_motion,
            runtime_errors,
            raw_cdp_exceptions,
        )
    }
}

fn default_target_kind() -> QcTargetKind {
    QcTargetKind::AppScreen
}

fn default_constraints_json() -> String {
    "{}".to_string()
}

fn default_viewports() -> Vec<u32> {
    CANONICAL_APP_VIEWPORTS.to_vec()
}

fn default_fixture_ref() -> String {
    "default".to_string()
}

fn default_ssim_threshold() -> f64 {
    DEFAULT_SSIM_PASS_THRESHOLD
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcRunResponseData {
    pub qc_run_id: String,
    pub project_id: String,
    pub target_kind: QcTargetKind,
    pub target_id: String,
    pub layout_sha1: String,
    pub viewports: Vec<u32>,
    pub verdict: QcVerdict,
    pub effective_verdict: String,
    #[serde(default)]
    pub waived_rule_count: usize,
    #[serde(default)]
    pub dynamic_rule_verdicts: Vec<DynamicRuleVerdict>,
    pub p0_count: usize,
    pub p1_count: usize,
    pub ssim_score: Option<f64>,
    pub issues: Vec<QcIssue>,
    pub autofix_attempt: u8,
    pub max_autofix_attempts: u8,
    pub cache_hit: bool,
    pub used_fallback: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flow_completeness: Option<FlowCompletenessReport>,
    pub rules_evaluated: usize,
    pub breaker_status: CdpBreakerStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interactive_qc: Option<DomExecutionProbeResult>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum QcAutoFixMode {
    #[serde(rename = "DETERMINISTIC_LINT_FIX")]
    DeterministicLintFix,
    #[serde(rename = "AGENT_PATCH")]
    AgentPatch,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QcAutoFixRequest {
    pub project_id: String,
    pub qc_run_id: String,
    pub issue_ids: Vec<String>,
    pub mode: QcAutoFixMode,
    pub attempt_number: u32,
    #[serde(default)]
    pub current_html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcAutoFixResponseData {
    pub qc_run_id: String,
    pub project_id: String,
    pub mode: QcAutoFixMode,
    pub attempt_number: u8,
    pub max_autofix_attempts: u8,
    pub remaining_attempts: u8,
    pub patched_html: String,
    pub previous_html: String,
    pub fixed_issue_ids: Vec<String>,
    pub unfixable_issue_ids: Vec<String>,
    pub elapsed_ms: f64,
    pub llm_tokens_used: u32,
    pub diff_summary: Vec<String>,
    pub rollback_supported: bool,
    pub requires_agent_patch: bool,
}

fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

fn err_resp(
    status: StatusCode,
    code: &str,
    message: &str,
    field: Option<&str>,
    details: Option<serde_json::Value>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.to_string(),
                field: field.map(str::to_string),
                request_id,
                details,
            },
        }),
    )
        .into_response()
}

fn ok_resp<T: Serialize>(data: T, request_id: String) -> Response {
    (
        StatusCode::OK,
        Json(ApiSuccessEnvelope {
            ok: true,
            data,
            request_id,
        }),
    )
        .into_response()
}

fn require_caller<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<&'a VerifiedLegacyIngress, Response> {
    let verified = caller.ok_or_else(|| {
        err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing verified authentication credentials",
            None,
            None,
            request_id.to_string(),
        )
    })?;
    if verified.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
        return Err(err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Untrusted Bearer token rejected",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(verified)
}

fn require_editor_role(verified: &VerifiedLegacyIngress, request_id: &str) -> Result<(), Response> {
    let allowed = matches!(
        verified.principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    );
    if !allowed {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Visual QC mutation requires editor or admin role",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn resolve_tenant_for_project(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<String, Response> {
    let trimmed = project_id.trim();
    let project_uuid = Uuid::parse_str(trimmed).map_err(|_| {
        err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be a valid UUID",
            Some("projectId"),
            None,
            request_id.to_string(),
        )
    })?;
    match verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified)) {
        Ok(_) => {
            let conn = state.registry.pool().connection().map_err(|_| {
                err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    None,
                    None,
                    request_id.to_string(),
                )
            })?;
            let tenant_id: String = conn
                .query_row(
                    "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
                    params![trimmed],
                    |r| r.get(0),
                )
                .map_err(|_| {
                    err_resp(
                        StatusCode::NOT_FOUND,
                        "PROJECT_NOT_FOUND",
                        "Project not found",
                        Some("projectId"),
                        None,
                        request_id.to_string(),
                    )
                })?;
            if matches!(
                verified.kind,
                LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
            ) && verified.principal.tenant_id.trim() != tenant_id.trim()
            {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId"),
                    None,
                    request_id.to_string(),
                ));
            }
            Ok(tenant_id)
        }
        Err(HarnessError::ProjectNotFound { .. }) => Err(err_resp(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId"),
            None,
            request_id.to_string(),
        )),
        Err(_) => Err(err_resp(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Project access denied",
            Some("projectId"),
            None,
            request_id.to_string(),
        )),
    }
}

fn normalized_viewports_for_cache(kind: QcTargetKind, requested: &[u32]) -> Vec<u32> {
    if kind == QcTargetKind::PresentationSlide {
        return vec![1920];
    }
    let mut vp: Vec<u32> = requested
        .iter()
        .copied()
        .filter(|&w| (320..=1920).contains(&w))
        .collect();
    if vp.is_empty() {
        vp.extend_from_slice(CANONICAL_APP_VIEWPORTS);
    }
    vp.sort_unstable_by(|a, b| b.cmp(a));
    vp.dedup();
    vp
}

fn hash_bytes_sha256(bytes: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().into()
}

fn compute_qc_cache_key(
    req: &QcRunRequest,
    norm_viewports: &[u32],
    probe_reduced_motion: bool,
    probe_observations: &[DomProbeControlObservation],
    runtime_errors: &[RuntimePageErrorEvent],
    raw_cdp_exceptions: &[serde_json::Value],
) -> String {
    let base_sha1 = compute_layout_sha1(
        &req.html,
        &req.constraints_json,
        norm_viewports,
        &req.fixture_ref,
    );
    let effective_threshold = if req.ssim_threshold > 0.0 {
        req.ssim_threshold
    } else {
        DEFAULT_SSIM_PASS_THRESHOLD
    };
    let geom_bytes = serde_json::to_vec(&req.geometry_nodes).unwrap_or_default();
    let geom_digest = hash_bytes_sha256(&geom_bytes);

    let flow_nodes_bytes = serde_json::to_vec(&req.flow_nodes).unwrap_or_default();
    let flow_edges_bytes = serde_json::to_vec(&req.flow_edges).unwrap_or_default();
    let mut flow_hasher = Sha256::new();
    flow_hasher.update((flow_nodes_bytes.len() as u64).to_be_bytes());
    flow_hasher.update(&flow_nodes_bytes);
    flow_hasher.update((flow_edges_bytes.len() as u64).to_be_bytes());
    flow_hasher.update(&flow_edges_bytes);
    let flow_digest: [u8; 32] = flow_hasher.finalize().into();

    let mut rgba_hasher = Sha256::new();
    rgba_hasher.update(req.frame_width.to_be_bytes());
    rgba_hasher.update(req.frame_height.to_be_bytes());
    match req.reference_rgba.as_deref() {
        Some(buf) => {
            rgba_hasher.update([1u8]);
            rgba_hasher.update((buf.len() as u64).to_be_bytes());
            rgba_hasher.update(buf);
        }
        None => rgba_hasher.update([0u8]),
    }
    match req.candidate_rgba.as_deref() {
        Some(buf) => {
            rgba_hasher.update([1u8]);
            rgba_hasher.update((buf.len() as u64).to_be_bytes());
            rgba_hasher.update(buf);
        }
        None => rgba_hasher.update([0u8]),
    }
    let rgba_digest: [u8; 32] = rgba_hasher.finalize().into();

    let probe_obs_bytes = serde_json::to_vec(probe_observations).unwrap_or_default();
    let probe_obs_digest = hash_bytes_sha256(&probe_obs_bytes);
    let runtime_err_bytes = serde_json::to_vec(runtime_errors).unwrap_or_default();
    let runtime_err_digest = hash_bytes_sha256(&runtime_err_bytes);
    let raw_cdp_bytes = serde_json::to_vec(raw_cdp_exceptions).unwrap_or_default();
    let raw_cdp_digest = hash_bytes_sha256(&raw_cdp_bytes);

    let mut hasher = Sha256::new();
    for part in [
        base_sha1.as_bytes(),
        req.target_kind.as_db_str().as_bytes(),
        if req.force_no_browser { b"1" } else { b"0" },
        if probe_reduced_motion { b"1" } else { b"0" },
        &effective_threshold.to_bits().to_be_bytes(),
        &geom_digest,
        &flow_digest,
        &rgba_digest,
        &probe_obs_digest,
        &runtime_err_digest,
        &raw_cdp_digest,
    ] {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part);
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(40);
    for byte in &digest[..20] {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// Reusable async Visual QC evaluation entry point for both `POST /api/v1/qc/run`
/// and downstream gates (e.g. Story 10.2 `Builder != Scorer` verifier).
pub async fn evaluate_qc_for_project(
    state: &DaemonAppState,
    req: QcRunRequest,
) -> Result<QcRunResponseData, String> {
    evaluate_qc_for_project_with_probe(state, req, false, &[]).await
}

pub async fn evaluate_qc_for_project_with_probe(
    state: &DaemonAppState,
    req: QcRunRequest,
    probe_reduced_motion: bool,
    probe_observations: &[DomProbeControlObservation],
) -> Result<QcRunResponseData, String> {
    evaluate_qc_for_project_with_runtime_errors(
        state,
        req,
        probe_reduced_motion,
        probe_observations,
        &[],
    )
    .await
}

pub async fn evaluate_qc_for_project_with_runtime_errors(
    state: &DaemonAppState,
    req: QcRunRequest,
    probe_reduced_motion: bool,
    probe_observations: &[DomProbeControlObservation],
    runtime_errors: &[RuntimePageErrorEvent],
) -> Result<QcRunResponseData, String> {
    evaluate_qc_for_project_with_runtime_and_cdp(
        state,
        req,
        probe_reduced_motion,
        probe_observations,
        runtime_errors,
        &[],
    )
    .await
}

pub async fn evaluate_qc_for_project_with_runtime_and_cdp(
    state: &DaemonAppState,
    mut req: QcRunRequest,
    probe_reduced_motion: bool,
    probe_observations: &[DomProbeControlObservation],
    runtime_errors: &[RuntimePageErrorEvent],
    raw_cdp_exceptions: &[serde_json::Value],
) -> Result<QcRunResponseData, String> {
    if req.target_id.trim().is_empty() || req.target_id.len() > 160 {
        return Err("targetId must be 1..=160 chars".into());
    }
    if req.html.len() > MAX_HTML_LEN {
        return Err("HTML payload exceeds 512KB limit".into());
    }

    // Codex F-01: Always auto-load V43 compiled_spec_constraints (or compile on-the-fly when
    // specs/assets/waivers exist) and merge server-authoritative contract into constraints_json
    // BEFORE computing layout_sha1 or running PooledCdpEvaluator.
    {
        let mut conn = state
            .registry
            .pool()
            .connection()
            .map_err(|e| format!("storage connection unavailable: {e}"))?;
        if let Some(server_contract_json) = load_or_compile_server_spec_contract_json(
            &mut conn,
            &req.project_id,
            req.target_kind,
            &req.target_id,
        )? {
            req.constraints_json = merge_server_contract_into_constraints_json(
                &req.constraints_json,
                &server_contract_json,
            );
        }
    }

    let pool = shared_cdp_evaluator();
    let norm_viewports = normalized_viewports_for_cache(req.target_kind, &req.viewports);
    let cache_sha1 = compute_qc_cache_key(
        &req,
        &norm_viewports,
        probe_reduced_motion,
        probe_observations,
        runtime_errors,
        raw_cdp_exceptions,
    );

    let has_browser_inputs = !req.geometry_nodes.is_empty()
        || !probe_observations.is_empty()
        || !req.html.trim().is_empty()
        || has_interactive_controls_in_html(&req.html)
        || (req.reference_rgba.is_some()
            && req.candidate_rgba.is_some()
            && req.frame_width > 0
            && req.frame_height > 0);
    let live_verification_ready =
        !req.force_no_browser && has_browser_inputs && pool.can_attempt_cdp();

    if !req.force_refresh {
        let conn = state
            .registry
            .pool()
            .connection()
            .map_err(|e| format!("storage connection unavailable: {e}"))?;
        ensure_v26_tables(&conn).map_err(|e| format!("ensure v26 failed: {e}"))?;

        type CachedQcRow = (
            String,
            String,
            String,
            String,
            String,
            i64,
            i64,
            Option<f64>,
            String,
            i64,
            i64,
            String,
        );
        let project_tenant_id = resolve_qc_project_tenant(&conn, &req.project_id)?;
        let cached: Option<CachedQcRow> = conn
            .query_row(
                "SELECT id, target_kind, target_id, viewports_json, verdict, p0_count, p1_count, ssim_score, issues_json, autofix_attempt, created_at, metrics_json
                 FROM qc_gate_runs
                 WHERE project_id = ?1 AND tenant_id = ?2 AND layout_sha1 = ?3 AND target_id = ?4
                 ORDER BY created_at DESC
                 LIMIT 1",
                params![req.project_id.trim(), project_tenant_id, cache_sha1, req.target_id.trim()],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                        row.get(9)?,
                        row.get(10)?,
                        row.get(11)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| format!("cache lookup failed: {e}"))?;

        if let Some((
            id,
            kind_raw,
            target_id,
            vp_raw,
            verdict_raw,
            p0,
            p1,
            ssim_score,
            issues_raw,
            attempt,
            created_at,
            metrics_raw,
        )) = cached
        {
            let db_verdict =
                QcVerdict::from_db_str(&verdict_raw).unwrap_or(QcVerdict::UnverifiedNoBrowser);
            let persisted_metrics: PersistedQcMetrics =
                serde_json::from_str(&metrics_raw).unwrap_or_default();
            let verdict = if db_verdict == QcVerdict::UnverifiedNoBrowser {
                QcVerdict::UnverifiedNoBrowser
            } else if persisted_metrics.waived_rule_count > 0
                && p0 <= 0
                && (db_verdict == QcVerdict::Pass
                    || persisted_metrics
                        .effective_verdict
                        .eq_ignore_ascii_case("PASS_WITH_USER_WAIVER"))
            {
                QcVerdict::PassWithUserWaiver
            } else {
                db_verdict
            };
            let effective_verdict = verdict_wire_str(verdict).to_string();
            let cached_iqc =
                get_cached_interactive_qc_result(&id).or(persisted_metrics.interactive_qc);
            let missing_live_iqc = verdict != QcVerdict::UnverifiedNoBrowser
                && !req.force_no_browser
                && has_interactive_controls_in_html(&req.html)
                && pool.can_attempt_cdp()
                && cached_iqc.as_ref().is_none_or(|iqc| {
                    iqc.probe_status == html_forge::visual_qc::DomProbeStatus::UnverifiedNoBrowser
                })
                && probe_observations.is_empty();
            let stale_unverified = (verdict == QcVerdict::UnverifiedNoBrowser
                && live_verification_ready)
                || missing_live_iqc;
            if !stale_unverified {
                let target_kind = QcTargetKind::from_db_str(&kind_raw).unwrap_or(req.target_kind);
                let viewports: Vec<u32> =
                    serde_json::from_str(&vp_raw).unwrap_or_else(|_| norm_viewports.clone());
                let issues: Vec<QcIssue> = serde_json::from_str(&issues_raw).unwrap_or_default();
                let used_fallback = verdict == QcVerdict::UnverifiedNoBrowser;
                let flow_completeness =
                    if target_kind == QcTargetKind::FullFlow || !req.flow_nodes.is_empty() {
                        Some(audit_e2e_flow_completeness(
                            &req.flow_nodes,
                            &req.flow_edges,
                        ))
                    } else {
                        None
                    };
                let interactive_qc = if let Some(iqc) = cached_iqc {
                    Some(iqc)
                } else if !probe_observations.is_empty() && !req.force_no_browser {
                    Some(BoundedDomExecutionProbe::evaluate_observations(
                        &req.html,
                        probe_observations,
                        probe_reduced_motion,
                        false,
                        0,
                    ))
                } else {
                    Some(BoundedDomExecutionProbe::unverified_no_browser(
                        &req.html,
                        probe_reduced_motion,
                    ))
                };
                return Ok(QcRunResponseData {
                    qc_run_id: id,
                    project_id: req.project_id,
                    target_kind,
                    target_id,
                    layout_sha1: cache_sha1,
                    viewports,
                    verdict,
                    effective_verdict,
                    waived_rule_count: persisted_metrics.waived_rule_count,
                    dynamic_rule_verdicts: persisted_metrics.dynamic_rule_verdicts,
                    p0_count: p0.max(0) as usize,
                    p1_count: p1.max(0) as usize,
                    ssim_score,
                    issues,
                    autofix_attempt: attempt.clamp(0, i64::from(MAX_AUTOFIX_ATTEMPTS)) as u8,
                    max_autofix_attempts: MAX_AUTOFIX_ATTEMPTS,
                    cache_hit: true,
                    used_fallback,
                    fallback_mode: if used_fallback {
                        Some("iframe_bridge_fallback".to_string())
                    } else {
                        None
                    },
                    flow_completeness,
                    rules_evaluated: html_forge::visual_qc::registered_qc_rules().len(),
                    breaker_status: pool.breaker_status(),
                    interactive_qc,
                    created_at,
                });
            }
        }
    }

    let eval_input = VisualQcEvalInput {
        target_kind: req.target_kind,
        target_id: req.target_id.clone(),
        html: req.html.clone(),
        constraints_json: req.constraints_json.clone(),
        viewports: norm_viewports,
        fixture_ref: req.fixture_ref.clone(),
        geometry_nodes: req.geometry_nodes.clone(),
        flow_nodes: req.flow_nodes.clone(),
        flow_edges: req.flow_edges.clone(),
        reference_rgba: req.reference_rgba.clone(),
        candidate_rgba: req.candidate_rgba.clone(),
        frame_width: req.frame_width,
        frame_height: req.frame_height,
        ssim_threshold: req.ssim_threshold,
        force_no_browser: req.force_no_browser,
    };

    let pool_clone = Arc::clone(&pool);
    let probe_obs_owned = probe_observations.to_vec();
    let mut eval_res = tokio::task::spawn_blocking(move || {
        pool_clone.evaluate_with_dom_probe(
            &eval_input,
            true,
            probe_reduced_motion,
            &probe_obs_owned,
        )
    })
    .await
    .map_err(|e| format!("visual qc worker panicked: {e}"))?;

    if !runtime_errors.is_empty() {
        let primary_vp = *eval_res.viewports.first().unwrap_or(&1440);
        let r46_issues = runtime_page_error_events_to_issues(runtime_errors, primary_vp);
        if !r46_issues.is_empty() {
            eval_res.issues.extend(r46_issues);
            eval_res.p0_count = eval_res
                .issues
                .iter()
                .filter(|i| i.severity == QcSeverity::P0)
                .count();
            eval_res.p1_count = eval_res
                .issues
                .iter()
                .filter(|i| i.severity == QcSeverity::P1)
                .count();
            if eval_res.p0_count > 0 {
                eval_res.verdict = QcVerdict::Fail;
            }
        }
    }

    let final_verdict =
        if eval_res.verdict != QcVerdict::UnverifiedNoBrowser && eval_res.p0_count > 0 {
            QcVerdict::Fail
        } else if eval_res.waived_rule_count > 0
            && matches!(
                eval_res.verdict,
                QcVerdict::Pass | QcVerdict::PassWithUserWaiver
            )
        {
            QcVerdict::PassWithUserWaiver
        } else {
            eval_res.verdict
        };
    let effective_verdict = verdict_wire_str(final_verdict).to_string();

    let qc_run_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().timestamp_millis();
    let viewports_json =
        serde_json::to_string(&eval_res.viewports).unwrap_or_else(|_| "[]".to_string());
    let issues_json = serde_json::to_string(&eval_res.issues).unwrap_or_else(|_| "[]".to_string());
    let metrics_json = serde_json::to_string(&PersistedQcMetrics {
        effective_verdict: effective_verdict.clone(),
        waived_rule_count: eval_res.waived_rule_count,
        dynamic_rule_verdicts: eval_res.dynamic_rule_verdicts.clone(),
        interactive_qc: eval_res.interactive_qc.clone(),
    })
    .unwrap_or_else(|_| "{}".to_string());

    let mut conn = state
        .registry
        .pool()
        .connection()
        .map_err(|e| format!("storage connection unavailable: {e}"))?;
    ensure_v26_tables(&conn).map_err(|e| format!("ensure v26 failed: {e}"))?;

    let project_tenant_id = resolve_qc_project_tenant(&conn, &req.project_id)?;
    retry_on_busy("insert_qc_gate_run_tx", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT INTO qc_gate_runs (
                id, tenant_id, project_id, target_kind, target_id, layout_sha1, viewports_json,
                verdict, p0_count, p1_count, ssim_score, issues_json, autofix_attempt, created_at, metrics_json
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13, ?14)",
            params![
                qc_run_id,
                project_tenant_id,
                req.project_id.trim(),
                eval_res.target_kind.as_db_str(),
                eval_res.target_id,
                cache_sha1,
                viewports_json,
                final_verdict.as_db_str(),
                eval_res.p0_count as i64,
                eval_res.p1_count as i64,
                eval_res.ssim_score,
                issues_json,
                created_at,
                metrics_json,
            ],
        )?;
        tx.commit()?;
        Ok(())
    })
    .map_err(|e| format!("insert qc_gate_runs failed: {e}"))?;

    cache_interactive_qc_result(&qc_run_id, eval_res.interactive_qc.as_ref());

    Ok(QcRunResponseData {
        qc_run_id,
        project_id: req.project_id,
        target_kind: eval_res.target_kind,
        target_id: eval_res.target_id,
        layout_sha1: cache_sha1,
        viewports: eval_res.viewports,
        verdict: final_verdict,
        effective_verdict,
        waived_rule_count: eval_res.waived_rule_count,
        dynamic_rule_verdicts: eval_res.dynamic_rule_verdicts,
        p0_count: eval_res.p0_count,
        p1_count: eval_res.p1_count,
        ssim_score: eval_res.ssim_score,
        issues: eval_res.issues,
        autofix_attempt: 0,
        max_autofix_attempts: MAX_AUTOFIX_ATTEMPTS,
        cache_hit: false,
        used_fallback: eval_res.used_fallback,
        fallback_mode: eval_res.fallback_mode,
        flow_completeness: eval_res.flow_completeness,
        rules_evaluated: eval_res.rules_evaluated,
        breaker_status: eval_res.breaker_status,
        interactive_qc: eval_res.interactive_qc,
        created_at,
    })
}

async fn handle_post_qc_run(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_BODY_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds 1MB limit",
            Some("body"),
            None,
            request_id,
        );
    }
    let payload: QcRunHttpPayload = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(err) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid QC run payload: {err}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let req_session_id = payload
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if req_session_id.as_deref().is_some_and(|s| s.len() > 128) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_SESSION_ID",
            "sessionId must be <= 128 characters",
            Some("sessionId"),
            None,
            request_id,
        );
    }
    let (req, probe_reduced_motion, runtime_errors, raw_cdp_exceptions) = payload.into_parts();
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tid) => tid,
        Err(resp) => return resp,
    };
    let qc_project_id = req.project_id.trim().to_string();
    let qc_started = std::time::Instant::now();
    let runtime_groping = (runtime_errors.len() + raw_cdp_exceptions.len()) as i64;

    match evaluate_qc_for_project_with_runtime_and_cdp(
        &state,
        req,
        probe_reduced_motion,
        &[],
        &runtime_errors,
        &raw_cdp_exceptions,
    )
    .await
    {
        Ok(data) => {
            // Story 16.3 Point 3: QC Self-Healing & Goal-Drift Gate via DecisionCascadeClient
            let (is_fail, qc_candidates) =
                build_qc_decision_candidates(data.p0_count, data.p1_count, data.verdict);
            let qc_verdict = execute_workflow_decision_cascade_and_audit(
                &state,
                &tenant_id,
                &qc_project_id,
                domain::decision::CascadeStage::Decision2,
                &format!(
                    "qc_self_healing_and_drift_gate target={} verdict={:?} p0={} p1={}",
                    data.target_id, data.verdict, data.p0_count, data.p1_count
                ),
                &format!(
                    "qc_run_id={} layout_sha1={}",
                    data.qc_run_id, data.layout_sha1
                ),
                &data.layout_sha1,
                qc_candidates,
                data.autofix_attempt.max(1),
            )
            .await;

            let tier_used_str = qc_verdict
                .as_ref()
                .map(|v| match v.tier_used {
                    domain::decision::DecisionTier::LocalFts5Bm25 => "LOCAL_CDP_QC".to_string(),
                    other => other.as_db_str().to_string(),
                })
                .unwrap_or_else(|| "LOCAL_CDP_QC".to_string());
            let qc_elapsed_ms = qc_started.elapsed().as_millis() as i64;
            let has_caller_session = req_session_id.is_some();
            let diag_session_id =
                req_session_id.unwrap_or_else(|| format!("qc:{}", data.qc_run_id));
            record_harness_usage_events_nonblocking(
                state.registry.pool(),
                vec![HarnessUsageEventInput {
                    tenant_id: tenant_id.clone(),
                    project_id: qc_project_id.clone(),
                    session_id: diag_session_id.clone(),
                    stage_name: "QC_AUDIT".to_string(),
                    entity_kind: "tool".to_string(),
                    entity_id: "visual_qc".to_string(),
                    visibility_bucket: classify_visibility_bucket("visual_qc").to_string(),
                    jit_hit_kind: if is_fail {
                        "re_requested".to_string()
                    } else {
                        "first_try_hit".to_string()
                    },
                    applied_to_output: 1,
                    // Local CDP layout audit uses 0 LLM tokens; keep FinOps counters clean.
                    tokens_in: 0,
                    tokens_out: 0,
                    cached_tokens: 0,
                    latency_ms: qc_elapsed_ms,
                }],
                Some(HarnessSessionDiagDelta {
                    session_id: diag_session_id,
                    tenant_id,
                    project_id: qc_project_id,
                    adapter_kind: "visual_qc".to_string(),
                    model_family: "local_cdp".to_string(),
                    decision_tier_used: tier_used_str,
                    delta_turns: i64::from(!has_caller_session),
                    delta_drift_turns: i64::from(is_fail),
                    delta_drift_steps: data.p0_count as i64,
                    delta_groping_count: runtime_groping,
                    delta_user_correction_turns: 0,
                    delta_qc_retry_count: if is_fail {
                        1
                    } else {
                        i64::from(data.autofix_attempt)
                    },
                    cache_hit_ratio_bp: if data.cache_hit { 10_000 } else { 0 },
                    is_stateless_cli_probe: false,
                }),
            );

            ok_resp(data, request_id)
        }
        Err(msg) => {
            let status = if msg.starts_with("PROJECT_NOT_FOUND:") {
                StatusCode::NOT_FOUND
            } else if msg.starts_with("PROJECT_TENANT_") {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            };
            err_resp(
                status,
                if status == StatusCode::NOT_FOUND {
                    "PROJECT_NOT_FOUND"
                } else if status == StatusCode::FORBIDDEN {
                    "PROJECT_TENANT_MISMATCH"
                } else {
                    "QC_EVALUATION_FAILED"
                },
                &msg,
                None,
                None,
                request_id,
            )
        }
    }
}

async fn handle_post_qc_auto_fix(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_BODY_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds 1MB limit",
            Some("body"),
            None,
            request_id,
        );
    }
    let req: QcAutoFixRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(err) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid QC auto-fix payload: {err}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tid) => tid,
        Err(resp) => return resp,
    };
    if req.issue_ids.is_empty() {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "issueIds must contain at least one issue identifier",
            Some("issueIds"),
            None,
            request_id,
        );
    }
    if req.attempt_number == 0 || req.attempt_number > u32::from(MAX_AUTOFIX_ATTEMPTS) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "AUTOFIX_MAX_ATTEMPTS_EXCEEDED",
            "Auto-Fix is strictly capped at MAX_ATTEMPTS = 3 to prevent runaway CSS rewrites",
            Some("attemptNumber"),
            Some(serde_json::json!({
                "attemptNumber": req.attempt_number,
                "maxAttempts": MAX_AUTOFIX_ATTEMPTS
            })),
            request_id,
        );
    }

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v26_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            &format!("Failed to initialize qc_gate_runs schema: {err}"),
            None,
            None,
            request_id,
        );
    }

    enum AutoFixTxOutcome {
        NotFound,
        MaxAttemptsExceeded {
            persisted_attempts: i64,
        },
        Completed {
            attempt_number: u8,
            fix: DeterministicLintFixResult,
            requires_agent_patch: bool,
        },
    }

    let requested_set: std::collections::HashSet<&str> =
        req.issue_ids.iter().map(String::as_str).collect();
    let tx_outcome = match retry_on_busy("qc_auto_fix_tx", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row_opt: Option<(String, i64)> = tx
            .query_row(
                "SELECT issues_json, autofix_attempt FROM qc_gate_runs WHERE id = ?1 AND project_id = ?2 AND tenant_id = ?3",
                params![req.qc_run_id.trim(), req.project_id.trim(), tenant_id.trim()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        let Some((issues_json, persisted_attempts)) = row_opt else {
            return Ok(AutoFixTxOutcome::NotFound);
        };

        if req.mode == QcAutoFixMode::AgentPatch
            && persisted_attempts >= i64::from(MAX_AUTOFIX_ATTEMPTS)
        {
            return Ok(AutoFixTxOutcome::MaxAttemptsExceeded { persisted_attempts });
        }

        let stored_issues: Vec<QcIssue> = serde_json::from_str(&issues_json).unwrap_or_default();
        let selected_issues: Vec<QcIssue> = stored_issues
            .into_iter()
            .filter(|i| requested_set.contains(i.id.as_str()))
            .collect();

        match req.mode {
            QcAutoFixMode::DeterministicLintFix => {
                // Deterministic lint_fix uses 0 LLM tokens and MUST NOT increment autofix_attempt.
                let fix = apply_deterministic_lint_fix(&req.current_html, &selected_issues);
                let requires_agent_patch = !fix.unfixable_issue_ids.is_empty();
                let current_attempts =
                    persisted_attempts.clamp(0, i64::from(MAX_AUTOFIX_ATTEMPTS)) as u8;
                Ok(AutoFixTxOutcome::Completed {
                    attempt_number: current_attempts,
                    fix,
                    requires_agent_patch,
                })
            }
            QcAutoFixMode::AgentPatch => {
                let fix = apply_agent_structural_patch(&req.current_html, &selected_issues);
                let produced_patch =
                    fix.patched_html != fix.previous_html && !fix.diff_summary.is_empty();
                if produced_patch {
                    // Server-side monotonic increment (ignores client attemptNumber=1 replay).
                    let next_attempt =
                        (persisted_attempts + 1).clamp(1, i64::from(MAX_AUTOFIX_ATTEMPTS)) as u8;
                    tx.execute(
                        "UPDATE qc_gate_runs SET autofix_attempt = ?1 WHERE id = ?2 AND project_id = ?3 AND tenant_id = ?4",
                        params![
                            i64::from(next_attempt),
                            req.qc_run_id.trim(),
                            req.project_id.trim(),
                            tenant_id.trim()
                        ],
                    )?;
                    tx.commit()?;
                    Ok(AutoFixTxOutcome::Completed {
                        attempt_number: next_attempt,
                        fix,
                        requires_agent_patch: false,
                    })
                } else {
                    // Zero patch operations could be produced -> do NOT increment autofix_attempt.
                    let current_attempts =
                        persisted_attempts.clamp(0, i64::from(MAX_AUTOFIX_ATTEMPTS)) as u8;
                    Ok(AutoFixTxOutcome::Completed {
                        attempt_number: current_attempts,
                        fix,
                        requires_agent_patch: false,
                    })
                }
            }
        }
    }) {
        Ok(outcome) => outcome,
        Err(HarnessError::SqliteBusy { .. }) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Failed to acquire SQLite write transaction after retry",
                None,
                None,
                request_id,
            );
        }
        Err(_) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Failed to persist autofix attempt counter",
                None,
                None,
                request_id,
            );
        }
    };

    match tx_outcome {
        AutoFixTxOutcome::NotFound => err_resp(
            StatusCode::NOT_FOUND,
            "QC_RUN_NOT_FOUND",
            "Referenced QC gate run does not exist for this project",
            Some("qcRunId"),
            None,
            request_id,
        ),
        AutoFixTxOutcome::MaxAttemptsExceeded { persisted_attempts } => err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "AUTOFIX_MAX_ATTEMPTS_EXCEEDED",
            "Maximum 3 Agent Auto-Fix attempts already consumed for this QC run; restore snapshot or edit manually",
            Some("attemptNumber"),
            Some(serde_json::json!({
                "persistedAttempts": persisted_attempts,
                "maxAttempts": MAX_AUTOFIX_ATTEMPTS
            })),
            request_id,
        ),
        AutoFixTxOutcome::Completed {
            attempt_number,
            fix,
            requires_agent_patch,
        } => ok_resp(
            QcAutoFixResponseData {
                qc_run_id: req.qc_run_id,
                project_id: req.project_id,
                mode: req.mode,
                attempt_number,
                max_autofix_attempts: MAX_AUTOFIX_ATTEMPTS,
                remaining_attempts: MAX_AUTOFIX_ATTEMPTS.saturating_sub(attempt_number),
                patched_html: fix.patched_html,
                previous_html: fix.previous_html,
                fixed_issue_ids: fix.fixed_issue_ids,
                unfixable_issue_ids: fix.unfixable_issue_ids,
                elapsed_ms: fix.elapsed_ms,
                llm_tokens_used: fix.llm_tokens_used,
                diff_summary: fix.diff_summary,
                rollback_supported: true,
                requires_agent_patch,
            },
            request_id,
        ),
    }
}

pub fn visual_qc_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/qc/run", post(handle_post_qc_run))
        .route("/api/v1/qc/auto-fix", post(handle_post_qc_auto_fix))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_probe(controls_probed: usize) -> DomExecutionProbeResult {
        DomExecutionProbeResult {
            linter_passed: true,
            probe_status: html_forge::visual_qc::DomProbeStatus::Passed,
            controls_probed,
            reduced_motion_checked: true,
            navigation_intercepted: true,
            timed_out: false,
            elapsed_ms: 5,
            defects: Vec::new(),
        }
    }

    #[test]
    fn interactive_qc_cache_evicts_oldest_half_instead_of_clearing_all() {
        let mut cache = BoundedInteractiveQcCache::default();
        for i in 0..INTERACTIVE_QC_CACHE_CAP {
            cache.insert(format!("run-{i}"), sample_probe(i));
        }
        // Touch run-0 so it becomes the most recently used entry
        assert_eq!(cache.get("run-0").map(|r| r.controls_probed), Some(0));
        // Insert one more entry to trigger bounded oldest-half eviction
        cache.insert("run-new".to_string(), sample_probe(9999));

        assert_eq!(cache.entries.len(), (INTERACTIVE_QC_CACHE_CAP / 2) + 1);
        assert!(
            cache.get("run-0").is_some(),
            "recently accessed entry must survive LRU half eviction"
        );
        assert!(
            cache.get("run-new").is_some(),
            "newly inserted entry must be present"
        );
        assert!(
            cache
                .get(&format!("run-{}", INTERACTIVE_QC_CACHE_CAP - 1))
                .is_some(),
            "newest half entry must survive eviction"
        );
        assert!(
            cache.get("run-1").is_none(),
            "oldest untouched entry must be evicted"
        );
    }

    #[test]
    fn http_payload_parses_cdp_runtime_exceptions_and_local_404_into_r46_errors() {
        let body = serde_json::json!({
            "projectId": "00000000-0000-0000-0000-000000000001",
            "targetId": "scr-home",
            "html": "<main><h1>Hi</h1></main>",
            "runtimeErrors": [
                { "kind": "unhandledrejection", "message": "Promise rejected", "location": "main.js:8" }
            ],
            "cdpExceptions": [
                {
                    "exceptionDetails": {
                        "text": "Uncaught",
                        "url": "http://127.0.0.1:4170/bundle.js",
                        "lineNumber": 2,
                        "columnNumber": 9,
                        "exception": { "description": "TypeError: cannot read x" }
                    }
                },
                {
                    "response": { "status": 404, "url": "/assets/missing.css" }
                },
                {
                    "response": { "status": 404, "url": "https://cdn.example.com/ignored.css" }
                }
            ]
        });
        let payload: QcRunHttpPayload = serde_json::from_value(body).expect("valid payload");
        let (req, _rm, runtime_errors, raw_cdp) = payload.into_parts();
        assert_eq!(runtime_errors.len(), 3);
        let key_with_cdp =
            compute_qc_cache_key(&req, &[1440], false, &[], &runtime_errors, &raw_cdp);
        let key_empty_cdp = compute_qc_cache_key(&req, &[1440], false, &[], &runtime_errors, &[]);
        assert_ne!(key_with_cdp, key_empty_cdp);
        let issues = runtime_page_error_events_to_issues(&runtime_errors, 1440);
        assert_eq!(issues.len(), 3);
        assert!(issues
            .iter()
            .all(|i| i.rule_id == "R46_RUNTIME_PAGE_ERROR" && i.severity == QcSeverity::P0));
        assert!(issues[0].message.contains("Promise rejected"));
        assert!(issues[1].message.contains("TypeError: cannot read x"));
        assert!(issues[2].message.contains("HTTP 404"));
    }

    #[test]
    fn failing_qc_excludes_pass_candidate_from_decision_audit() {
        let (is_fail_p0, cands_fail) = build_qc_decision_candidates(2, 10, QcVerdict::Fail);
        assert!(is_fail_p0);
        assert!(
            !cands_fail.iter().any(|c| c.id == "PASS"),
            "failing QC run must not include PASS candidate"
        );
        let (is_fail_ok, cands_ok) = build_qc_decision_candidates(0, 3, QcVerdict::Pass);
        assert!(!is_fail_ok);
        assert!(cands_ok.iter().any(|c| c.id == "PASS"));
    }

    #[tokio::test]
    async fn r3_persisted_qc_metrics_restores_interactive_qc_from_sqlite() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join(".cowok-design/r3-iqc.db");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            &db_path,
            dir.path(),
        ))
        .expect("wal");
        let reg = Arc::new(spec_registry::SpecRegistry::new(pool));
        let now_ms = chrono::Utc::now().timestamp_millis();
        {
            let conn = reg.pool().connection().unwrap();
            conn.execute(
                "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
                 VALUES ('proj-iqc', 'tenant-iqc', 'proj-iqc', 'IQC', ?1, '', 'ACTIVE', ?2, ?2)",
                rusqlite::params![dir.path().to_string_lossy().as_ref(), now_ms],
            )
            .unwrap();
        }
        let state = DaemonAppState::new(reg.clone(), "127.0.0.1".into(), 4170);
        let payload: QcRunHttpPayload = serde_json::from_value(serde_json::json!({
            "projectId": "proj-iqc",
            "targetKind": "APP_SCREEN",
            "targetId": "scr-iqc",
            "html": "<main data-ff-id='root'><button type='button'>Save</button></main>",
            "viewports": [1440],
            "geometryNodes": [{
                "ffId": "root",
                "tag": "main",
                "bbox": { "x": 0.0, "y": 0.0, "width": 320.0, "height": 80.0 },
                "zIndex": 0,
                "scrollWidth": 320.0,
                "clientWidth": 320.0,
                "scrollHeight": 80.0,
                "clientHeight": 80.0,
                "fontSizePx": 16.0,
                "lineHeightRatio": 1.5,
                "isInteractive": false,
                "isVisible": true,
                "pointerEventsNone": false,
                "textLen": 4,
                "hasAriaLabel": true,
                "hasFocusRing": true
            }]
        }))
        .expect("payload");
        let (req, _, _, _) = payload.into_parts();
        let obs = vec![html_forge::visual_qc::DomProbeControlObservation {
            selector: "button".into(),
            control_kind: "button".into(),
            transitioned: true,
            aria_or_dom_changed: true,
            visual_style_changed: false,
            reduced_motion_active: false,
            navigation_intercepted: false,
        }];
        let first = evaluate_qc_for_project_with_runtime_and_cdp(
            &state,
            req.clone(),
            false,
            &obs,
            &[],
            &[],
        )
        .await
        .expect("first qc run");
        let first_iqc = first.interactive_qc.expect("first interactive_qc present");
        assert_eq!(
            first_iqc.probe_status,
            html_forge::visual_qc::DomProbeStatus::Passed
        );

        // Verify SQLite metrics_json persisted interactiveQc
        {
            let conn = reg.pool().connection().unwrap();
            let raw_metrics: String = conn
                .query_row(
                    "SELECT metrics_json FROM qc_gate_runs WHERE id = ?1",
                    rusqlite::params![first.qc_run_id],
                    |r| r.get(0),
                )
                .unwrap();
            let parsed_metrics: PersistedQcMetrics = serde_json::from_str(&raw_metrics).unwrap();
            assert_eq!(
                parsed_metrics
                    .interactive_qc
                    .as_ref()
                    .map(|i| i.probe_status),
                Some(html_forge::visual_qc::DomProbeStatus::Passed)
            );
        }

        // Simulate daemon restart / RAM cache miss by clearing SHARED_INTERACTIVE_QC_CACHE
        if let Ok(mut guard) = interactive_qc_cache().lock() {
            guard.entries.clear();
        }

        let cached =
            evaluate_qc_for_project_with_runtime_and_cdp(&state, req, false, &obs, &[], &[])
                .await
                .expect("cached qc run");
        assert!(cached.cache_hit);
        let restored_iqc = cached
            .interactive_qc
            .expect("restored interactive_qc from SQLite");
        assert_eq!(
            restored_iqc.probe_status,
            html_forge::visual_qc::DomProbeStatus::Passed
        );
        assert_eq!(restored_iqc.controls_probed, first_iqc.controls_probed);
    }
}
