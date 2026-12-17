// @story 05.5, 17.3
// @implements Incremental non-destructive edge-case detection (detect-edge-cases & apply-edge-cases)
use std::collections::{BTreeSet, HashMap, HashSet};

use chrono::Utc;
use rusqlite::{params, Transaction};
use serde::{Deserialize, Serialize};
use spec_registry::{map_sqlite_error, SqlitePool};
use uuid::Uuid;

use crate::cycle_detection::ensure_not_self_loop;
use crate::models::{
    validate_portal_key, validate_write_portal_key, FlowNodeDto, FlowServiceError,
    FlowTransitionDto,
};
use crate::queries::{
    ensure_project_and_graph, ensure_project_and_graph_for_portal_in_session,
    list_project_portals_for_session_in_tx, load_nodes_for_graph_in_tx,
    load_transitions_for_graph_in_tx, resolve_effective_session_scope_in_tx,
};
use crate::synthesizer::SeverityBand;
use crate::{with_deferred_tx, with_immediate_tx};

pub const MAX_APPLY_CANDIDATES: usize = 64;
const MAX_CANDIDATE_STR_LEN: usize = 128;
const SATELLITE_OFFSET_X: f64 = 280.0;
const SATELLITE_OFFSET_Y: f64 = 155.0;
const COLLISION_DX: f64 = 190.0;
const COLLISION_DY: f64 = 95.0;
const MAX_SPIRAL_ATTEMPTS: usize = 24;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DetectEdgeCasesRequest {
    pub project_id: String,
    #[serde(default)]
    pub portal_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EdgeCaseCandidate {
    pub candidate_id: String,
    pub edge_case_class: String,
    pub reason_code: String,
    pub source_node_id: String,
    pub source_screen_key: String,
    pub source_title: String,
    pub suggested_screen_key: String,
    pub suggested_title: String,
    pub trigger_event: String,
    pub reason: String,
    pub severity_band: SeverityBand,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DetectEdgeCasesPlan {
    pub project_id: String,
    pub portal_key: String,
    pub scanned_primary_count: u32,
    pub existing_edge_case_count: u32,
    pub candidates: Vec<EdgeCaseCandidate>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyEdgeCasesRequest {
    pub project_id: String,
    #[serde(default)]
    pub portal_key: Option<String>,
    pub candidates: Vec<EdgeCaseCandidate>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyEdgeCasesResult {
    pub project_id: String,
    pub portal_key: String,
    pub added_nodes: Vec<FlowNodeDto>,
    pub added_edges: Vec<FlowTransitionDto>,
    pub skipped_duplicate_count: u32,
    pub total_edge_case_count: u32,
}

fn is_edge_case_node(node: &FlowNodeDto, substate_tiers: &HashMap<String, String>) -> bool {
    node.node_type == "condition"
        || node.screen_key.starts_with("fmea-")
        || node.screen_key.starts_with("edge-")
        || node.note.contains("tier:EDGE_CASE")
        || substate_tiers
            .get(&node.id)
            .is_some_and(|t| t == "EDGE_CASE")
}

fn extract_edge_case_class(node: &FlowNodeDto) -> Option<String> {
    for class in ["E1", "E2", "E3", "E4", "E5", "E6"] {
        if node.note.contains(&format!("class:{class}"))
            || node
                .screen_key
                .starts_with(&format!("edge-{}-", class.to_ascii_lowercase()))
        {
            return Some(class.to_string());
        }
    }
    if node.screen_key.starts_with("fmea-empty") {
        return Some("E1".to_string());
    }
    if node.screen_key.starts_with("fmea-dirty") {
        return Some("E2".to_string());
    }
    if node.screen_key.starts_with("fmea-network") {
        return Some("E3".to_string());
    }
    if node.screen_key.starts_with("fmea-privacy") {
        return Some("E4".to_string());
    }
    if node.screen_key.starts_with("fmea-concurrent") {
        return Some("E5".to_string());
    }
    if node.screen_key.starts_with("fmea-critical") {
        return Some("E6".to_string());
    }
    None
}

const VALID_EDGE_CASE_CLASSES: [&str; 6] = ["E1", "E2", "E3", "E4", "E5", "E6"];
const MAX_TRIGGER_EVENT_LEN: usize = 128;
const MAX_REASON_CODE_LEN: usize = 64;
const MAX_REASON_TEXT_LEN: usize = 500;

fn load_substate_tiers_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
) -> Result<HashMap<String, String>, FlowServiceError> {
    let mut stmt = tx
        .prepare(
            "SELECT fns.node_id, \
                    CASE WHEN MAX(CASE WHEN fns.flow_tier = 'EDGE_CASE' THEN 1 ELSE 0 END) = 1 \
                         THEN 'EDGE_CASE' ELSE 'PRIMARY' END AS resolved_tier \
             FROM flow_node_substates fns \
             INNER JOIN flow_nodes fn ON fn.id = fns.node_id \
             WHERE fns.project_id = ?1 AND fn.tenant_id = ?2 AND fn.project_id = ?1 \
             GROUP BY fns.node_id",
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prep_substate_tiers")))?;
    let rows = stmt
        .query_map(params![project_id, tenant_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "query_substate_tiers")))?;
    let mut map = HashMap::new();
    for item in rows {
        let (nid, tier) = item.map_err(|e| {
            FlowServiceError::from_harness(map_sqlite_error(e, "read_substate_tier"))
        })?;
        map.insert(nid, tier);
    }
    Ok(map)
}

fn resolve_read_or_write_portal_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
    portal_key: Option<&str>,
) -> Result<String, FlowServiceError> {
    if let Some(raw) = portal_key.map(str::trim).filter(|s| !s.is_empty()) {
        return validate_portal_key(raw);
    }
    let portals = list_project_portals_for_session_in_tx(tx, tenant_id, project_id, session_id)?;
    if portals.len() > 1 {
        return Err(FlowServiceError::new(
            400,
            "PORTAL_KEY_REQUIRED",
            "Select a specific portal before detecting or applying edge cases on a multi-portal project",
        ));
    }
    Ok(portals
        .into_iter()
        .next()
        .map(|p| p.portal_key)
        .unwrap_or_else(|| "default".to_string()))
}

fn short_node_suffix(node_id: &str) -> String {
    let alnum: String = node_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .take(6)
        .collect();
    if alnum.is_empty() {
        "node".to_string()
    } else {
        alnum
    }
}

fn matches_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|k| haystack.contains(k))
}

struct CandidateSpec<'a> {
    class: &'a str,
    reason_code: &'a str,
    short_title: &'a str,
    trigger_event: &'a str,
    reason: &'a str,
    severity_band: SeverityBand,
}

struct EdgeCaseRule<'a> {
    spec: CandidateSpec<'a>,
    keywords: &'a [&'a str],
}

fn build_candidate(
    node: &FlowNodeDto,
    spec: &CandidateSpec<'_>,
    existing_keys: &HashSet<String>,
) -> Option<EdgeCaseCandidate> {
    let clean_key = node
        .screen_key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_ascii_lowercase();
    let suffix = short_node_suffix(&node.id);
    let prefix = format!("edge-{}-", spec.class.to_ascii_lowercase());
    let base_key: String = if clean_key.is_empty() {
        format!("{prefix}{suffix}")
    } else {
        format!("{prefix}{clean_key}").chars().take(110).collect()
    };
    let suggested_screen_key = if existing_keys.contains(&base_key) {
        let disambiguated: String = format!(
            "{prefix}{}-{suffix}",
            if clean_key.is_empty() {
                "screen"
            } else {
                clean_key.as_str()
            }
        )
        .chars()
        .take(118)
        .collect();
        if existing_keys.contains(&disambiguated) {
            return None;
        }
        disambiguated
    } else {
        base_key
    };
    Some(EdgeCaseCandidate {
        candidate_id: format!("{}:{}", node.id, spec.class),
        edge_case_class: spec.class.to_string(),
        reason_code: spec.reason_code.to_string(),
        source_node_id: node.id.clone(),
        source_screen_key: node.screen_key.clone(),
        source_title: node.title.clone(),
        suggested_screen_key,
        suggested_title: format!("{} — {}", node.title.trim(), spec.short_title)
            .chars()
            .take(98)
            .collect(),
        trigger_event: spec.trigger_event.to_string(),
        reason: spec.reason.to_string(),
        severity_band: spec.severity_band,
    })
}

fn detect_candidates_for_primary_node(
    node: &FlowNodeDto,
    primary_count: usize,
    edges: &[FlowTransitionDto],
    covered_by_node: &HashMap<String, HashSet<String>>,
    existing_keys: &HashSet<String>,
) -> Vec<EdgeCaseCandidate> {
    let hay =
        format!("{} {} {}", node.screen_key, node.title, node.route_path).to_ascii_lowercase();
    let covered = covered_by_node.get(&node.id);
    let is_covered = |cls: &str| covered.is_some_and(|set| set.contains(cls));
    let mut out = Vec::new();

    let has_if_else = edges
        .iter()
        .any(|e| e.source_node_id == node.id && e.flow_type == "if_else");
    let has_if_not = edges
        .iter()
        .any(|e| e.source_node_id == node.id && e.flow_type == "if_not");
    let has_any_edge = edges
        .iter()
        .any(|e| e.source_node_id == node.id || e.target_node_id == node.id);

    if has_if_else && !has_if_not && !is_covered("E6") {
        let spec = CandidateSpec {
            class: "E6",
            reason_code: "missing_if_not_fallback",
            short_title: "Conditional Fallback",
            trigger_event: "onFallbackRequired",
            reason: "Conditional branch lacks an explicit fallback / recovery path",
            severity_band: SeverityBand::High,
        };
        if let Some(c) = build_candidate(node, &spec, existing_keys) {
            out.push(c);
        }
    }

    if !has_any_edge && primary_count >= 2 && !is_covered("E1") {
        let spec = CandidateSpec {
            class: "E1",
            reason_code: "orphan_entry_point",
            short_title: "Unconnected / First-Run Empty",
            trigger_event: "onEmptyOrUnlinked",
            reason: "Screen has no incoming or outgoing transitions yet",
            severity_band: SeverityBand::Medium,
        };
        if let Some(c) = build_candidate(node, &spec, existing_keys) {
            out.push(c);
        }
    }

    let rules: [EdgeCaseRule<'_>; 6] = [
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E1",
                reason_code: "empty_dataset",
                short_title: "Empty State",
                trigger_event: "onEmptyData",
                reason: "List or hub needs an empty-state guide",
                severity_band: SeverityBand::Medium,
            },
            keywords: &[
                "list",
                "dashboard",
                "hub",
                "library",
                "search",
                "project",
                "gallery",
                "overview",
                "history",
                "table",
                "feed",
                "home",
            ],
        },
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E2",
                reason_code: "dirty_input_validation",
                short_title: "Validation Error",
                trigger_event: "onInvalidInput",
                reason: "Form or input flow needs dirty-paste & field validation recovery",
                severity_band: SeverityBand::Medium,
            },
            keywords: &[
                "form", "create", "edit", "new", "upload", "import", "login", "signup", "register",
                "checkout", "setting", "config", "brief", "prompt", "wizard",
            ],
        },
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E3",
                reason_code: "network_timeout_retry",
                short_title: "Network Retry",
                trigger_event: "onNetworkTimeout",
                reason: "Async operation needs timeout & retry fallback",
                severity_band: SeverityBand::High,
            },
            keywords: &[
                "studio",
                "render",
                "generate",
                "sync",
                "upload",
                "checkout",
                "payment",
                "dashboard",
                "api",
                "export",
                "publish",
                "search",
                "connect",
                "chat",
            ],
        },
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E4",
                reason_code: "permission_guard",
                short_title: "Access Denied Guard",
                trigger_event: "onUnauthorized",
                reason: "Protected or admin view needs permission & privacy guard",
                severity_band: SeverityBand::High,
            },
            keywords: &[
                "admin",
                "setting",
                "role",
                "permission",
                "team",
                "member",
                "billing",
                "vault",
                "key",
                "auth",
                "account",
                "security",
                "workspace",
            ],
        },
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E5",
                reason_code: "concurrent_stale_conflict",
                short_title: "Sync Conflict Guard",
                trigger_event: "onStaleConflict",
                reason: "Collaborative or stateful editor needs concurrent conflict recovery",
                severity_band: SeverityBand::Medium,
            },
            keywords: &[
                "editor",
                "studio",
                "canvas",
                "collab",
                "review",
                "timeline",
                "document",
                "spec",
                "board",
                "workspace",
            ],
        },
        EdgeCaseRule {
            spec: CandidateSpec {
                class: "E6",
                reason_code: "critical_abort_recovery",
                short_title: "Abort & Rollback",
                trigger_event: "onCriticalAbort",
                reason: "High-impact action needs cancel/rollback confirmation",
                severity_band: SeverityBand::Critical,
            },
            keywords: &[
                "payment", "checkout", "billing", "delete", "remove", "publish", "deploy",
                "export", "render", "transfer", "archive",
            ],
        },
    ];

    for rule in &rules {
        if !is_covered(rule.spec.class)
            && matches_any(&hay, rule.keywords)
            && !out.iter().any(|c| c.edge_case_class == rule.spec.class)
        {
            if let Some(c) = build_candidate(node, &rule.spec, existing_keys) {
                out.push(c);
            }
        }
    }

    if out.is_empty() && !is_covered("E3") && node.node_type == "screen" {
        let fallback_spec = CandidateSpec {
            class: "E3",
            reason_code: "network_timeout_retry",
            short_title: "Error & Retry State",
            trigger_event: "onRequestFailed",
            reason: "Screen lacks an explicit network/load failure recovery branch",
            severity_band: SeverityBand::Medium,
        };
        if let Some(c) = build_candidate(node, &fallback_spec, existing_keys) {
            out.push(c);
        }
    }
    out
}

pub fn detect_uncovered_edge_cases_for_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    req: &DetectEdgeCasesRequest,
) -> Result<DetectEdgeCasesPlan, FlowServiceError> {
    detect_uncovered_edge_cases_for_portal_in_session(pool, tenant_id, None, req)
}

pub fn detect_uncovered_edge_cases_for_portal_in_session(
    pool: &SqlitePool,
    tenant_id: &str,
    session_id: Option<&str>,
    req: &DetectEdgeCasesRequest,
) -> Result<DetectEdgeCasesPlan, FlowServiceError> {
    let project_id = req.project_id.trim().to_string();
    if project_id.is_empty() || project_id.len() > 128 {
        return Err(FlowServiceError::new(
            422,
            "VALIDATION_ERROR",
            "projectId must be 1..=128 characters",
        ));
    }
    if req
        .portal_key
        .as_deref()
        .map(str::trim)
        .is_some_and(|k| k.eq_ignore_ascii_case("all"))
    {
        return Err(FlowServiceError::new(
            403,
            "READ_ONLY_OVERVIEW",
            "Cannot detect edge cases in cross-portal overview mode",
        ));
    }

    with_deferred_tx(pool, |tx| {
        let _proj_check = ensure_project_and_graph(tx, tenant_id, &project_id, false)?;
        let effective_sid =
            resolve_effective_session_scope_in_tx(tx, tenant_id, &project_id, session_id)?;
        let sid_opt = (!effective_sid.is_empty()).then_some(effective_sid.as_str());
        let portal_key = resolve_read_or_write_portal_in_tx(
            tx,
            tenant_id,
            &project_id,
            sid_opt,
            req.portal_key.as_deref(),
        )?;
        if portal_key == "all" {
            return Err(FlowServiceError::new(
                400,
                "PORTAL_KEY_REQUIRED",
                "Select a specific portal before detecting edge cases",
            ));
        }
        let hdr = ensure_project_and_graph_for_portal_in_session(
            tx,
            tenant_id,
            &project_id,
            sid_opt,
            &portal_key,
            None,
            false,
        )?;
        if hdr.id.starts_with("virtual-") {
            return Ok(DetectEdgeCasesPlan {
                project_id,
                portal_key,
                scanned_primary_count: 0,
                existing_edge_case_count: 0,
                candidates: Vec::new(),
            });
        }

        let nodes = load_nodes_for_graph_in_tx(tx, tenant_id, &project_id, &hdr.id)?;
        let edges = load_transitions_for_graph_in_tx(tx, tenant_id, &project_id, &hdr.id)?;
        let substate_tiers = load_substate_tiers_in_tx(tx, tenant_id, &project_id)?;

        let mut existing_keys = HashSet::new();
        let mut edge_case_by_id: HashMap<String, String> = HashMap::new();
        let mut primary_nodes = Vec::new();
        let mut existing_edge_case_count = 0u32;

        for node in &nodes {
            existing_keys.insert(node.screen_key.clone());
            if is_edge_case_node(node, &substate_tiers) {
                existing_edge_case_count += 1;
                if let Some(cls) = extract_edge_case_class(node) {
                    edge_case_by_id.insert(node.id.clone(), cls);
                }
            } else {
                primary_nodes.push(node.clone());
            }
        }

        let mut covered_by_node: HashMap<String, HashSet<String>> = HashMap::new();
        for edge in &edges {
            if let Some(cls) = edge_case_by_id.get(&edge.target_node_id) {
                covered_by_node
                    .entry(edge.source_node_id.clone())
                    .or_default()
                    .insert(cls.clone());
            }
        }

        let mut candidates = Vec::new();
        for node in &primary_nodes {
            for cand in detect_candidates_for_primary_node(
                node,
                primary_nodes.len(),
                &edges,
                &covered_by_node,
                &existing_keys,
            ) {
                existing_keys.insert(cand.suggested_screen_key.clone());
                candidates.push(cand);
            }
        }

        Ok(DetectEdgeCasesPlan {
            project_id,
            portal_key,
            scanned_primary_count: primary_nodes.len() as u32,
            existing_edge_case_count,
            candidates,
        })
    })
}

fn find_free_satellite_pos(base_x: f64, base_y: f64, occupied: &[(f64, f64)]) -> (f64, f64) {
    for step in 0..MAX_SPIRAL_ATTEMPTS {
        let col = (step % 4) as f64;
        let row = (step / 4) as f64;
        let cand_x = base_x + col * SATELLITE_OFFSET_X;
        let cand_y = base_y + SATELLITE_OFFSET_Y + row * SATELLITE_OFFSET_Y;
        let collides = occupied.iter().any(|(ox, oy)| {
            (ox - cand_x).abs() < COLLISION_DX && (oy - cand_y).abs() < COLLISION_DY
        });
        if !collides {
            return (cand_x, cand_y);
        }
    }
    (
        base_x + SATELLITE_OFFSET_X,
        base_y + SATELLITE_OFFSET_Y * 2.0,
    )
}

pub fn apply_selected_edge_cases_for_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    req: &ApplyEdgeCasesRequest,
) -> Result<ApplyEdgeCasesResult, FlowServiceError> {
    apply_selected_edge_cases_for_portal_in_session(pool, tenant_id, None, req)
}

pub fn apply_selected_edge_cases_for_portal_in_session(
    pool: &SqlitePool,
    tenant_id: &str,
    session_id: Option<&str>,
    req: &ApplyEdgeCasesRequest,
) -> Result<ApplyEdgeCasesResult, FlowServiceError> {
    let project_id = req.project_id.trim().to_string();
    if project_id.is_empty() || project_id.len() > 128 {
        return Err(FlowServiceError::new(
            422,
            "VALIDATION_ERROR",
            "projectId must be 1..=128 characters",
        ));
    }
    if req.candidates.len() > MAX_APPLY_CANDIDATES {
        return Err(FlowServiceError::new(
            422,
            "VALIDATION_ERROR",
            "Too many candidates",
        ));
    }
    if req
        .portal_key
        .as_deref()
        .map(str::trim)
        .is_some_and(|k| k.eq_ignore_ascii_case("all"))
    {
        return Err(FlowServiceError::new(
            403,
            "READ_ONLY_OVERVIEW",
            "Cannot apply edge cases in cross-portal overview mode",
        ));
    }
    let explicit_portal = validate_write_portal_key(req.portal_key.as_deref())?;

    with_immediate_tx(pool, |tx| {
        let _proj_check = ensure_project_and_graph(tx, tenant_id, &project_id, false)?;
        let effective_sid =
            resolve_effective_session_scope_in_tx(tx, tenant_id, &project_id, session_id)?;
        let sid_opt = (!effective_sid.is_empty()).then_some(effective_sid.as_str());
        let portal_key = match explicit_portal.as_deref() {
            Some(pk) => pk.to_string(),
            None => resolve_read_or_write_portal_in_tx(tx, tenant_id, &project_id, sid_opt, None)?,
        };
        let hdr = ensure_project_and_graph_for_portal_in_session(
            tx,
            tenant_id,
            &project_id,
            sid_opt,
            &portal_key,
            None,
            false,
        )?;
        if hdr.id.starts_with("virtual-") {
            return Err(FlowServiceError::new(
                404,
                "PORTAL_NOT_FOUND",
                format!("Portal '{portal_key}' not found"),
            ));
        }

        let existing_nodes = load_nodes_for_graph_in_tx(tx, tenant_id, &project_id, &hdr.id)?;
        let existing_edges = load_transitions_for_graph_in_tx(tx, tenant_id, &project_id, &hdr.id)?;
        let pre_tiers = load_substate_tiers_in_tx(tx, tenant_id, &project_id)?;
        let node_by_id: HashMap<String, &FlowNodeDto> =
            existing_nodes.iter().map(|n| (n.id.clone(), n)).collect();
        let edge_class_by_id: HashMap<String, String> = existing_nodes
            .iter()
            .filter(|n| is_edge_case_node(n, &pre_tiers))
            .filter_map(|n| extract_edge_case_class(n).map(|cls| (n.id.clone(), cls)))
            .collect();
        let mut covered_pairs: HashSet<(String, String)> = existing_edges
            .iter()
            .filter_map(|e| {
                edge_class_by_id
                    .get(&e.target_node_id)
                    .map(|cls| (e.source_node_id.clone(), cls.clone()))
            })
            .collect();
        let mut used_keys: BTreeSet<String> = existing_nodes
            .iter()
            .map(|n| n.screen_key.clone())
            .collect();
        let mut occupied: Vec<(f64, f64)> =
            existing_nodes.iter().map(|n| (n.pos_x, n.pos_y)).collect();

        let now_ms = Utc::now().timestamp_millis();
        let now_iso = now_ms.to_string();
        let mut added_nodes = Vec::new();
        let mut added_edges = Vec::new();
        let mut skipped_duplicate_count = 0u32;

        for cand in &req.candidates {
            let clean_sk = cand.suggested_screen_key.trim();
            let clean_class = cand.edge_case_class.trim();
            let clean_trigger = cand.trigger_event.trim();
            let clean_reason_code = cand.reason_code.trim();
            let clean_reason = cand.reason.trim();
            if clean_sk.is_empty()
                || clean_sk.chars().count() > MAX_CANDIDATE_STR_LEN
                || cand.suggested_title.trim().is_empty()
                || cand.suggested_title.trim().chars().count() > 100
                || !VALID_EDGE_CASE_CLASSES.contains(&clean_class)
                || clean_trigger.is_empty()
                || clean_trigger.chars().count() > MAX_TRIGGER_EVENT_LEN
                || clean_reason_code.is_empty()
                || clean_reason_code.chars().count() > MAX_REASON_CODE_LEN
                || clean_reason.chars().count() > MAX_REASON_TEXT_LEN
            {
                return Err(FlowServiceError::new(
                    422,
                    "VALIDATION_ERROR",
                    "Invalid edge-case candidate payload",
                ));
            }
            let Some(src) = node_by_id.get(cand.source_node_id.trim()) else {
                return Err(FlowServiceError::new(
                    404,
                    "NODE_NOT_FOUND",
                    format!("Source node '{}' not found in portal", cand.source_node_id),
                ));
            };
            if is_edge_case_node(src, &pre_tiers) {
                return Err(FlowServiceError::new(
                    422,
                    "VALIDATION_ERROR",
                    "Edge-case branches can only attach to primary nodes",
                ));
            }
            let pair_key = (src.id.clone(), clean_class.to_string());
            if covered_pairs.contains(&pair_key) || !used_keys.insert(clean_sk.to_string()) {
                skipped_duplicate_count += 1;
                continue;
            }
            covered_pairs.insert(pair_key);

            let new_node_id = Uuid::new_v4().to_string();
            let (pos_x, pos_y) = find_free_satellite_pos(src.pos_x, src.pos_y, &occupied);
            occupied.push((pos_x, pos_y));
            let note_val = format!(
                "tier:EDGE_CASE severity:{} class:{clean_class}",
                cand.severity_band.as_db_str()
            );
            let cluster_id = src
                .portal_group
                .clone()
                .unwrap_or_else(|| "cluster-main".to_string());
            let route_path = format!("/edge/{}", clean_class.to_ascii_lowercase());

            tx.execute(
                "INSERT INTO flow_nodes ( \
                    id, graph_id, tenant_id, project_id, portal_id, screen_key, title, node_type, \
                    route_path, component_entry_path, fixture_ref, fixture_json, note, viewport_preset, \
                    pos_x, pos_y, version, layout_version, created_at, updated_at, \
                    portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision \
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'condition', ?8, '', 'ERROR', '{}', ?9, 'desktop-1440', \
                           ?10, ?11, 1, 1, ?12, ?12, ?13, NULL, NULL, '[]', 1)",
                params![new_node_id, hdr.id, tenant_id, project_id, portal_key, clean_sk, cand.suggested_title.trim(), route_path, note_val, pos_x, pos_y, now_ms, cluster_id],
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "insert_edge_case_node")))?;

            ensure_not_self_loop(&src.id, &new_node_id)?;
            let if_not_id = Uuid::new_v4().to_string();
            let guard = Some(format!("edge_case == {clean_class}"));
            tx.execute(
                "INSERT INTO flow_edges ( \
                    id, graph_id, tenant_id, project_id, source_node_id, target_node_id, \
                    flow_type, trigger_event, guard_condition, version, \
                    source_cta_ff_id, max_loop_iterations, revision, created_at, updated_at \
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'if_not', ?7, ?8, 1, NULL, 3, 1, ?9, ?9)",
                params![
                    if_not_id,
                    hdr.id,
                    tenant_id,
                    project_id,
                    src.id,
                    new_node_id,
                    clean_trigger,
                    guard,
                    now_ms
                ],
            )
            .map_err(|e| {
                FlowServiceError::from_harness(map_sqlite_error(e, "insert_if_not_edge"))
            })?;

            let loopback_id = Uuid::new_v4().to_string();
            let loopback_guard = Some("retry_confirmed == true".to_string());
            tx.execute(
                "INSERT INTO flow_edges ( \
                    id, graph_id, tenant_id, project_id, source_node_id, target_node_id, \
                    flow_type, trigger_event, guard_condition, version, \
                    source_cta_ff_id, max_loop_iterations, revision, created_at, updated_at \
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'loopback', 'onRetryAction', ?7, 1, NULL, 3, 1, ?8, ?8)",
                params![loopback_id, hdr.id, tenant_id, project_id, new_node_id, src.id, loopback_guard, now_ms],
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "insert_loopback_edge")))?;

            let fixture_id = Uuid::new_v4().to_string();
            let payload_json = serde_json::json!({
                "substate": "ERROR",
                "edgeCaseClass": cand.edge_case_class,
                "reasonCode": cand.reason_code,
                "title": cand.suggested_title.trim(),
            })
            .to_string();
            tx.execute(
                "INSERT INTO screen_fixtures ( \
                    id, tenant_id, project_id, node_id, variant, payload_json, is_default, \
                    preset_key, sample_rows_json, revision, created_at, updated_at \
                 ) VALUES (?1, ?2, ?3, ?4, 'ERROR', ?5, 1, 'detected-edge-case', '[]', 1, ?6, ?6)",
                params![
                    fixture_id,
                    tenant_id,
                    project_id,
                    new_node_id,
                    payload_json,
                    now_ms
                ],
            )
            .map_err(|e| {
                FlowServiceError::from_harness(map_sqlite_error(e, "insert_edge_case_fixture"))
            })?;

            tx.execute(
                "INSERT INTO flow_node_substates ( \
                    node_id, project_id, substate, fixture_id, flow_tier, cluster_id, severity_band, updated_at \
                 ) VALUES (?1, ?2, 'ERROR', ?3, 'EDGE_CASE', ?4, ?5, ?6)",
                params![new_node_id, project_id, fixture_id, cluster_id, cand.severity_band.as_db_str(), now_ms],
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "insert_edge_case_substate")))?;

            added_nodes.push(FlowNodeDto {
                id: new_node_id.clone(),
                tenant_id: tenant_id.to_string(),
                project_id: project_id.clone(),
                portal_id: portal_key.clone(),
                screen_key: clean_sk.to_string(),
                title: cand.suggested_title.trim().to_string(),
                node_type: "condition".to_string(),
                route_path,
                component_entry_path: String::new(),
                fixture_ref: "ERROR".to_string(),
                fixture_json: "{}".to_string(),
                note: note_val,
                viewport_preset: "desktop-1440".to_string(),
                pos_x,
                pos_y,
                version: 1,
                layout_version: 1,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
                portal_group: Some(cluster_id),
                shared_app_shell_id: None,
                mini_skeleton_html: None,
                cta_pills_json: "[]".to_string(),
                revision: 1,
            });
            added_edges.push(FlowTransitionDto {
                id: if_not_id,
                tenant_id: tenant_id.to_string(),
                project_id: project_id.clone(),
                source_node_id: src.id.clone(),
                target_node_id: new_node_id.clone(),
                flow_type: "if_not".to_string(),
                trigger_event: cand.trigger_event.trim().to_string(),
                guard_condition: guard,
                version: 1,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
                source_cta_ff_id: None,
                max_loop_iterations: 3,
                revision: 1,
            });
            added_edges.push(FlowTransitionDto {
                id: loopback_id,
                tenant_id: tenant_id.to_string(),
                project_id: project_id.clone(),
                source_node_id: new_node_id,
                target_node_id: src.id.clone(),
                flow_type: "loopback".to_string(),
                trigger_event: "onRetryAction".to_string(),
                guard_condition: loopback_guard,
                version: 1,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
                source_cta_ff_id: None,
                max_loop_iterations: 3,
                revision: 1,
            });
        }

        if !added_nodes.is_empty() {
            tx.execute(
                "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
                params![now_ms, hdr.id],
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "bump_edge_case_graph")))?;
        }

        let substate_tiers = load_substate_tiers_in_tx(tx, tenant_id, &project_id)?;
        let all_nodes = load_nodes_for_graph_in_tx(tx, tenant_id, &project_id, &hdr.id)?;
        let total_edge_case_count = all_nodes
            .iter()
            .filter(|n| is_edge_case_node(n, &substate_tiers))
            .count() as u32;

        Ok(ApplyEdgeCasesResult {
            project_id: project_id.clone(),
            portal_key,
            added_nodes,
            added_edges,
            skipped_duplicate_count,
            total_edge_case_count,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::CreateFlowNodeInput;
    use crate::{create_node, get_snapshot};
    use spec_registry::SqliteWalConfig;
    use tempfile::TempDir;

    fn setup_pool() -> (TempDir, SqlitePool) {
        let dir = TempDir::new().expect("tempdir");
        let root = dir.path().canonicalize().expect("canon");
        let db_path = root.join(".cowok-design/edge_detect.sqlite3");
        let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, &root)).expect("wal pool");
        pool.connection()
            .expect("conn")
            .execute(
                "INSERT INTO projects (id, tenant_id, slug, name, product_brief, status, workspace_root, created_at, updated_at) \
                 VALUES ('p-det', 'local-default', 'p-det', 'P Det', 'Studio app', 'active', ?1, 100, 100)",
                params![root.to_string_lossy().as_ref()],
            )
            .expect("insert project");
        (dir, pool)
    }

    #[test]
    fn ut_r25_02_detect_and_apply_preserve_primary_coords_and_are_idempotent() {
        let (_dir, pool) = setup_pool();
        let node = create_node(
            &pool,
            "local-default",
            "p-det",
            &CreateFlowNodeInput {
                screen_key: "studio-checkout".to_string(),
                title: "Checkout Payment Studio".to_string(),
                node_type: "screen".to_string(),
                route_path: "/checkout".to_string(),
                component_entry_path: "src/Checkout.tsx".to_string(),
                pos_x: 320.0,
                pos_y: 220.0,
                portal_group: Some("cluster-main".to_string()),
                ..Default::default()
            },
        )
        .expect("create primary node");

        let detected = detect_uncovered_edge_cases_for_portal(
            &pool,
            "local-default",
            &DetectEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("default".to_string()),
            },
        )
        .expect("detect edge cases");

        assert_eq!(detected.scanned_primary_count, 1);
        assert!(detected
            .candidates
            .iter()
            .any(|c| c.edge_case_class == "E6"));
        assert!(detected
            .candidates
            .iter()
            .any(|c| c.edge_case_class == "E2"));

        let applied = apply_selected_edge_cases_for_portal(
            &pool,
            "local-default",
            &ApplyEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("default".to_string()),
                candidates: detected.candidates.clone(),
            },
        )
        .expect("apply edge cases");

        assert_eq!(applied.added_nodes.len(), detected.candidates.len());
        assert_eq!(applied.added_edges.len(), detected.candidates.len() * 2);

        // Primary node position MUST remain untouched.
        let reloaded = get_snapshot(&pool, "local-default", "p-det").expect("snapshot");
        let primary_after = reloaded
            .nodes
            .iter()
            .find(|n| n.id == node.id)
            .expect("primary exists");
        assert_eq!(primary_after.pos_x, 320.0);
        assert_eq!(primary_after.pos_y, 220.0);

        // Subsequent detect must return 0 candidates for already-covered classes!
        let detected_again = detect_uncovered_edge_cases_for_portal(
            &pool,
            "local-default",
            &DetectEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("default".to_string()),
            },
        )
        .expect("re-detect");
        assert!(detected_again.candidates.is_empty());
    }

    #[test]
    fn ut_r25_03_multi_portal_fail_closed_validation_and_key_collision_safe() {
        let (_dir, pool) = setup_pool();
        let n1 = create_node(
            &pool,
            "local-default",
            "p-det",
            &CreateFlowNodeInput {
                screen_key: "checkout_step".to_string(),
                title: "Checkout Step One".to_string(),
                node_type: "screen".to_string(),
                route_path: "/checkout/1".to_string(),
                ..Default::default()
            },
        )
        .expect("n1");
        let n2 = create_node(
            &pool,
            "local-default",
            "p-det",
            &CreateFlowNodeInput {
                screen_key: "checkout-step".to_string(),
                title: "Checkout Step Two".to_string(),
                node_type: "screen".to_string(),
                route_path: "/checkout/2".to_string(),
                ..Default::default()
            },
        )
        .expect("n2");

        // Same portal detect disambiguates checkout_step vs checkout-step without dropping n2 candidates.
        let det = detect_uncovered_edge_cases_for_portal(
            &pool,
            "local-default",
            &DetectEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("default".to_string()),
            },
        )
        .expect("detect collision-safe");
        let e2_keys: Vec<_> = det
            .candidates
            .iter()
            .filter(|c| {
                c.edge_case_class == "E2"
                    && (c.source_node_id == n1.id || c.source_node_id == n2.id)
            })
            .map(|c| c.suggested_screen_key.as_str())
            .collect();
        assert_eq!(e2_keys.len(), 2);
        assert_ne!(e2_keys[0], e2_keys[1]);

        // Reject invalid edgeCaseClass on apply.
        let mut bad_cand = det.candidates[0].clone();
        bad_cand.edge_case_class = "E99".to_string();
        let bad_err = apply_selected_edge_cases_for_portal(
            &pool,
            "local-default",
            &ApplyEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("default".to_string()),
                candidates: vec![bad_cand],
            },
        )
        .expect_err("invalid class must fail");
        assert_eq!(bad_err.status, 422);

        // Multi-portal omitted portalKey must fail closed with 400 PORTAL_KEY_REQUIRED.
        crate::create_portal(
            &pool,
            "local-default",
            "p-det",
            &crate::models::CreateFlowPortalInput {
                portal_key: "admin".to_string(),
                title: "Admin Portal".to_string(),
                ..Default::default()
            },
        )
        .expect("second portal");
        let mp_err = detect_uncovered_edge_cases_for_portal(
            &pool,
            "local-default",
            &DetectEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: None,
            },
        )
        .expect_err("multi-portal omitted portalKey must fail closed");
        assert_eq!(mp_err.status, 400);
        assert_eq!(mp_err.code, "PORTAL_KEY_REQUIRED");

        // Vietnamese / multi-byte title up to 98 Unicode scalars (>100 UTF-8 bytes) must apply cleanly without 422.
        let vi_title = "Màn hình kiểm tra thanh toán trực tuyến và xác thực bảo mật nhiều lớp dành cho khách hàng mới".to_string();
        assert!(vi_title.len() > 100 && vi_title.chars().count() <= 100);
        let vi_node = create_node(
            &pool,
            "local-default",
            "p-det",
            &CreateFlowNodeInput {
                portal_key: Some("admin".to_string()),
                screen_key: "vi-checkout-studio".to_string(),
                title: vi_title,
                node_type: "screen".to_string(),
                route_path: "/vi-checkout".to_string(),
                ..Default::default()
            },
        )
        .expect("vi node");
        assert!(!vi_node.id.is_empty());
        let vi_det = detect_uncovered_edge_cases_for_portal(
            &pool,
            "local-default",
            &DetectEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("admin".to_string()),
            },
        )
        .expect("vi detect");
        assert!(!vi_det.candidates.is_empty());
        let vi_app = apply_selected_edge_cases_for_portal(
            &pool,
            "local-default",
            &ApplyEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("admin".to_string()),
                candidates: vec![vi_det.candidates[0].clone()],
            },
        )
        .expect("vi apply should accept multi-byte <=100 char title");
        assert_eq!(vi_app.added_nodes.len(), 1);

        // Semantic (source_node_id, edge_case_class) deduplication must skip renamed key.
        let mut renamed_dup = vi_det.candidates[0].clone();
        renamed_dup.suggested_screen_key = "edge-renamed-dup-test".to_string();
        let dup_app = apply_selected_edge_cases_for_portal(
            &pool,
            "local-default",
            &ApplyEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("admin".to_string()),
                candidates: vec![renamed_dup],
            },
        )
        .expect("semantic dup apply");
        assert_eq!(dup_app.skipped_duplicate_count, 1);
        assert!(dup_app.added_nodes.is_empty());

        // Non-primary edge-case source node must be rejected 422.
        let mut bad_src = vi_det.candidates[0].clone();
        bad_src.source_node_id = vi_app.added_nodes[0].id.clone();
        bad_src.suggested_screen_key = "edge-nested-bad-src".to_string();
        let nested_err = apply_selected_edge_cases_for_portal(
            &pool,
            "local-default",
            &ApplyEdgeCasesRequest {
                project_id: "p-det".to_string(),
                portal_key: Some("admin".to_string()),
                candidates: vec![bad_src],
            },
        )
        .expect_err("non-primary source node must fail");
        assert_eq!(nested_err.status, 422);
    }
}
