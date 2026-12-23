// @story 19.2
// @implements Parallel Multi-Tool Extraction, Dynamic Round Budget, 3-Strike Stall Breaker & JIT ask_user Permission Registry
use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use axum::{
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    response::Response,
    Json,
};
use bot_fleet::validate_session_id;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::daemon_auth::{FlowPrincipal, VerifiedLegacyIngress};

use super::bot_fleet::{
    error_response, extract_request_id, ok_response, require_write_role, resolve_principal,
};
use super::DaemonAppState;

/// Maximum number of consecutive pure read-only tool calls allowed in one parallel batch.
pub const MAX_PARALLEL_READ_ONLY_TOOLS: usize = 4;

/// Default safety ceiling for dynamic time-budget-driven ReAct rounds.
pub const MAX_DYNAMIC_REACT_ROUNDS: u8 = 32;

const MAX_SYNTHESIS_RESERVE_MS: u64 = 20_000;
const SYNTHESIS_RESERVE_DIVISOR: u64 = 6;
const STALL_BREAKER_THRESHOLD: u8 = 3;
const MAX_REQUEST_ID_LEN: usize = 128;
const MAX_CUSTOM_ANSWER_LEN: usize = 4000;
const FENCE_OPEN_MARKER: &str = "```tool_call";
const FENCE_CLOSE_MARKER: &str = "```";

/// Extracts ALL fenced ```` ```tool_call ... ``` ```` blocks in emitted order.
/// Case-insensitive on the fence marker, backward compatible with single-block replies,
/// and safely skips malformed JSON or empty tool names without aborting subsequent blocks.
pub fn extract_react_tool_calls(raw: &str) -> Vec<(String, serde_json::Value)> {
    let lower = raw.to_ascii_lowercase();
    let mut results = Vec::new();
    let mut search_from = 0usize;

    while let Some(rel_start) = lower[search_from..].find(FENCE_OPEN_MARKER) {
        let marker_start = search_from + rel_start;
        let after_marker = marker_start + FENCE_OPEN_MARKER.len();
        let Some(nl_rel) = raw[after_marker..].find('\n') else {
            break;
        };
        let rest_of_fence_line = &raw[after_marker..after_marker + nl_rel];
        let body_start = after_marker + nl_rel + 1;
        if !rest_of_fence_line.trim().is_empty() {
            search_from = body_start;
            continue;
        }
        let Some(end_rel) = raw[body_start..].find(FENCE_CLOSE_MARKER) else {
            break;
        };
        let json_str = raw[body_start..body_start + end_rel].trim();
        search_from = body_start + end_rel + FENCE_CLOSE_MARKER.len();

        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_str) else {
            continue;
        };
        let Some(tool_raw) = parsed.get("tool").and_then(|v| v.as_str()) else {
            continue;
        };
        let tool = tool_raw.trim().to_string();
        if tool.is_empty() {
            continue;
        }
        let args = match parsed.get("args").cloned() {
            Some(val) if !val.is_null() => val,
            _ => serde_json::json!({}),
        };
        results.push((tool, args));
    }

    results
}

#[derive(Debug, Clone, PartialEq)]
pub enum ToolExecutionBatch {
    /// Up to `MAX_PARALLEL_READ_ONLY_TOOLS` (4) consecutive pure read-only tool calls.
    ReadOnlyParallel(Vec<(String, serde_json::Value)>),
    /// A single interactive `cowok_ask_user` pause isolated so semaphore permits can be released.
    InteractiveAsk((String, serde_json::Value)),
    /// A single mutating tool call executed strictly serially to preserve SQLite WAL ordering.
    MutatingSerial((String, serde_json::Value)),
}

/// Partitions an ordered list of tool calls into safe execution batches:
/// consecutive read-only calls are chunked up to `MAX_PARALLEL_READ_ONLY_TOOLS`,
/// interactive `cowok_ask_user` pauses are isolated in their own batch,
/// and mutating calls are always emitted as singleton serial batches in order.
pub fn partition_tool_call_batches<F>(
    calls: Vec<(String, serde_json::Value)>,
    mut is_read_only: F,
) -> Vec<ToolExecutionBatch>
where
    F: FnMut(&str) -> bool,
{
    let mut batches = Vec::new();
    let mut read_buf: Vec<(String, serde_json::Value)> = Vec::new();

    for (tool, args) in calls {
        if tool.trim() == "cowok_ask_user" {
            if !read_buf.is_empty() {
                batches.push(ToolExecutionBatch::ReadOnlyParallel(std::mem::take(
                    &mut read_buf,
                )));
            }
            batches.push(ToolExecutionBatch::InteractiveAsk((tool, args)));
        } else if is_read_only(&tool) {
            read_buf.push((tool, args));
            if read_buf.len() >= MAX_PARALLEL_READ_ONLY_TOOLS {
                batches.push(ToolExecutionBatch::ReadOnlyParallel(std::mem::take(
                    &mut read_buf,
                )));
            }
        } else {
            if !read_buf.is_empty() {
                batches.push(ToolExecutionBatch::ReadOnlyParallel(std::mem::take(
                    &mut read_buf,
                )));
            }
            batches.push(ToolExecutionBatch::MutatingSerial((tool, args)));
        }
    }

    if !read_buf.is_empty() {
        batches.push(ToolExecutionBatch::ReadOnlyParallel(read_buf));
    }

    batches
}

fn canonicalize_json(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Object(map) => {
            let sorted: BTreeMap<String, serde_json::Value> = map
                .iter()
                .map(|(k, v)| (k.clone(), canonicalize_json(v)))
                .collect();
            let mut out = serde_json::Map::with_capacity(sorted.len());
            for (k, v) in sorted {
                out.insert(k, v);
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(canonicalize_json).collect())
        }
        other => other.clone(),
    }
}

fn tool_call_fingerprint(tool: &str, args: &serde_json::Value) -> String {
    let canonical = canonicalize_json(args);
    let serialized = serde_json::to_string(&canonical).unwrap_or_else(|_| "{}".to_string());
    let mut hasher = Sha256::new();
    hasher.update(tool.trim().as_bytes());
    hasher.update([0u8]);
    hasher.update(serialized.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Time-budget-driven ReAct loop controller with reserved final synthesis window
/// and a 3-strike identical-call stall breaker.
#[derive(Debug, Clone)]
pub struct DynamicReactBudget {
    started_at: Instant,
    total_timeout_ms: u64,
    synthesis_reserve_ms: u64,
    max_safety_rounds: u8,
    last_call_fingerprint: Option<String>,
    consecutive_same_call: u8,
}

impl DynamicReactBudget {
    pub fn new(total_timeout_ms: u64, max_safety_rounds: u8) -> Self {
        let synthesis_reserve_ms =
            (total_timeout_ms / SYNTHESIS_RESERVE_DIVISOR).min(MAX_SYNTHESIS_RESERVE_MS);
        Self {
            started_at: Instant::now(),
            total_timeout_ms,
            synthesis_reserve_ms,
            max_safety_rounds,
            last_call_fingerprint: None,
            consecutive_same_call: 0,
        }
    }

    pub fn with_default_rounds(total_timeout_ms: u64) -> Self {
        Self::new(total_timeout_ms, MAX_DYNAMIC_REACT_ROUNDS)
    }

    pub fn synthesis_reserve_ms(&self) -> u64 {
        self.synthesis_reserve_ms
    }

    pub fn max_safety_rounds(&self) -> u8 {
        self.max_safety_rounds
    }

    pub fn usable_budget_ms(&self) -> u64 {
        self.total_timeout_ms
            .saturating_sub(self.synthesis_reserve_ms)
    }

    pub fn can_continue_round(&self, round: u8) -> bool {
        let elapsed_ms = self.started_at.elapsed().as_millis() as u64;
        self.can_continue_round_at_elapsed(round, elapsed_ms)
    }

    pub fn can_continue_round_at_elapsed(&self, round: u8, elapsed_ms: u64) -> bool {
        if round >= self.max_safety_rounds {
            return false;
        }
        elapsed_ms < self.usable_budget_ms()
    }

    /// Records a tool call fingerprint `(tool, canonical_args_sha256)`.
    /// Returns `true` when the exact same call has been issued 3 consecutive times.
    pub fn record_call_and_check_stall(&mut self, tool: &str, args: &serde_json::Value) -> bool {
        let fp = tool_call_fingerprint(tool, args);
        if self.last_call_fingerprint.as_deref() == Some(fp.as_str()) {
            self.consecutive_same_call = self.consecutive_same_call.saturating_add(1);
        } else {
            self.last_call_fingerprint = Some(fp);
            self.consecutive_same_call = 1;
        }
        self.consecutive_same_call >= STALL_BREAKER_THRESHOLD
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JitPermissionCardPayload {
    pub request_id: String,
    pub session_id: String,
    /// `"permission"` or `"clarification"`
    pub kind: String,
    pub title: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_preview: Option<String>,
    #[serde(default)]
    pub options: Vec<String>,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecisionKind {
    ApproveOnce,
    Deny,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionDecisionPayload {
    pub decision: PermissionDecisionKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_answer: Option<String>,
    #[serde(default)]
    pub cancelled: bool,
}

struct PendingPermissionEntry {
    tenant_id: String,
    scope_key: String,
    card: JitPermissionCardPayload,
    sender: oneshot::Sender<PermissionDecisionPayload>,
}

/// Thread-safe, tenant-isolated registry of pending JIT `ask_user` permission cards.
#[derive(Default)]
pub struct PendingPermissionRegistry {
    pending: Mutex<HashMap<String, PendingPermissionEntry>>,
}

static PENDING_PERMISSION_REGISTRY: OnceLock<PendingPermissionRegistry> = OnceLock::new();

pub fn pending_permission_registry() -> &'static PendingPermissionRegistry {
    PENDING_PERMISSION_REGISTRY.get_or_init(PendingPermissionRegistry::default)
}

impl PendingPermissionRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers a new pending permission card, rejecting duplicate `request_id` values so active
    /// waiters can never be silently overwritten.
    pub fn register(
        &self,
        tenant_id: &str,
        scope_key: &str,
        card: JitPermissionCardPayload,
    ) -> Result<oneshot::Receiver<PermissionDecisionPayload>, &'static str> {
        let req_id = card.request_id.clone();
        let mut guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        if guard.contains_key(&req_id) {
            return Err("DUPLICATE_PERMISSION_REQUEST_ID");
        }
        let (tx, rx) = oneshot::channel();
        let entry = PendingPermissionEntry {
            tenant_id: tenant_id.trim().to_string(),
            scope_key: scope_key.trim().to_string(),
            card,
            sender: tx,
        };
        guard.insert(req_id, entry);
        Ok(rx)
    }

    /// Resolves a pending permission card strictly matching both `tenant_id` and `session_id`.
    /// Returns `false` if the request ID is unknown, already resolved, or owned by another tenant/session.
    pub fn resolve(
        &self,
        tenant_id: &str,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecisionPayload,
    ) -> bool {
        let req_id = request_id.trim();
        let tenant = tenant_id.trim();
        let sid = session_id.trim();
        let entry = {
            let mut guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            match guard.get(req_id) {
                Some(existing)
                    if existing.tenant_id == tenant && existing.card.session_id == sid =>
                {
                    guard.remove(req_id)
                }
                _ => return false,
            }
        };
        match entry {
            Some(item) => item.sender.send(decision).is_ok(),
            None => false,
        }
    }

    /// Cancels and removes all pending cards belonging to `scope_key`, resolving each
    /// waiting oneshot receiver with `cancelled: true` so no futures or permits leak.
    pub fn cancel_scope(&self, scope_key: &str) -> usize {
        let target = scope_key.trim();
        let drained: Vec<PendingPermissionEntry> = {
            let mut guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, entry)| entry.scope_key == target)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        let count = drained.len();
        for item in drained {
            let _ = item.sender.send(PermissionDecisionPayload {
                decision: PermissionDecisionKind::Deny,
                custom_answer: None,
                cancelled: true,
            });
        }
        count
    }

    /// Cancels all pending permission cards belonging to `(tenant_id, session_id)` (e.g. on rewind).
    pub fn cancel_session(&self, tenant_id: &str, session_id: &str) -> usize {
        let tenant = tenant_id.trim();
        let sid = session_id.trim();
        let drained: Vec<PendingPermissionEntry> = {
            let mut guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, entry)| entry.tenant_id == tenant && entry.card.session_id == sid)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        let count = drained.len();
        for item in drained {
            let _ = item.sender.send(PermissionDecisionPayload {
                decision: PermissionDecisionKind::Deny,
                custom_answer: None,
                cancelled: true,
            });
        }
        count
    }

    pub fn pending_count_for_scope(&self, scope_key: &str) -> usize {
        let target = scope_key.trim();
        let guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .values()
            .filter(|entry| entry.scope_key == target)
            .count()
    }

    pub fn pending_cards_for_scope(
        &self,
        tenant_id: &str,
        scope_key: &str,
    ) -> Vec<JitPermissionCardPayload> {
        let tenant = tenant_id.trim();
        let target = scope_key.trim();
        let guard = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .values()
            .filter(|entry| entry.tenant_id == tenant && entry.scope_key == target)
            .map(|entry| entry.card.clone())
            .collect()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotFleetPermissionDecisionRequest {
    pub request_id: String,
    pub session_id: String,
    pub decision: PermissionDecisionKind,
    #[serde(default)]
    pub custom_answer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFleetPermissionDecisionData {
    pub resolved: bool,
    pub request_id: String,
    pub session_id: String,
    pub decision: PermissionDecisionKind,
}

/// `POST /api/v1/bot-fleet/permission-decision` — Resolves an inline JIT `ask_user` / permission card.
pub async fn handle_bot_fleet_permission_decision(
    State(_state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(req): Json<BotFleetPermissionDecisionRequest>,
) -> Response {
    let corr_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &corr_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &corr_id) {
        return resp;
    }

    let safe_sid = match validate_session_id(&req.session_id) {
        Ok(s) => s,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "sessionId must match ^[A-Za-z0-9._-]+$ without '..'",
                Some("sessionId".to_string()),
                None,
                corr_id,
            );
        }
    };

    let safe_req_id = req.request_id.trim();
    if safe_req_id.is_empty() || safe_req_id.len() > MAX_REQUEST_ID_LEN {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "requestId must be non-empty and at most 128 characters",
            Some("requestId".to_string()),
            None,
            corr_id,
        );
    }

    let custom_answer = match req.decision {
        PermissionDecisionKind::Custom => {
            let trimmed = req.custom_answer.as_deref().map(str::trim).unwrap_or("");
            if trimmed.is_empty() || trimmed.len() > MAX_CUSTOM_ANSWER_LEN {
                return error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_REQUEST",
                    "customAnswer must be non-empty and at most 4000 characters for custom decisions",
                    Some("customAnswer".to_string()),
                    None,
                    corr_id,
                );
            }
            Some(trimmed.to_string())
        }
        _ => None,
    };

    let payload = PermissionDecisionPayload {
        decision: req.decision,
        custom_answer,
        cancelled: false,
    };

    if !pending_permission_registry().resolve(&principal.tenant_id, &safe_sid, safe_req_id, payload)
    {
        return error_response(
            StatusCode::NOT_FOUND,
            "PERMISSION_REQUEST_NOT_FOUND",
            "Permission request not found, already resolved, or expired",
            Some("requestId".to_string()),
            None,
            corr_id,
        );
    }

    ok_response(
        BotFleetPermissionDecisionData {
            resolved: true,
            request_id: safe_req_id.to_string(),
            session_id: safe_sid,
            decision: req.decision,
        },
        corr_id,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_card(request_id: &str, session_id: &str) -> JitPermissionCardPayload {
        JitPermissionCardPayload {
            request_id: request_id.to_string(),
            session_id: session_id.to_string(),
            kind: "permission".to_string(),
            title: "Allow external fetch".to_string(),
            prompt: "Fetch documentation from example.com?".to_string(),
            tool_name: Some("cowok_web_research".to_string()),
            target_preview: Some("https://example.com/docs?token=secret".to_string()),
            options: vec![],
            created_at_ms: 1_735_000_000_000,
        }
    }

    #[test]
    fn extract_single_block_backward_compatible() {
        let raw = "Thinking...\n```tool_call\n{\"tool\":\"read_spec\",\"args\":{\"id\":\"FR-53\"}}\n```\nDone.";
        let calls = extract_react_tool_calls(raw);
        assert_eq!(
            calls,
            vec![(
                "read_spec".to_string(),
                serde_json::json!({ "id": "FR-53" })
            )]
        );
    }

    #[test]
    fn extract_multiple_blocks_case_insensitive_skips_malformed() {
        let raw = concat!(
            "First:\n```TOOL_CALL\n{\"tool\":\"a\",\"args\":{\"n\":1}}\n```\n",
            "Bad:\n```tool_call\n{not json}\n```\n",
            "Empty:\n```Tool_Call\n{\"tool\":\"  \"}\n```\n",
            "Ignore info:\n```tool_call_example\n{\"tool\":\"nope\"}\n```\n",
            "Second:\n```tool_call\n{\"tool\":\"b\"}\n```\n",
            "Third:\n```tool_call\r\n{\"tool\":\"c\",\"args\":null}\r\n```"
        );
        let calls = extract_react_tool_calls(raw);
        assert_eq!(
            calls,
            vec![
                ("a".to_string(), serde_json::json!({ "n": 1 })),
                ("b".to_string(), serde_json::json!({})),
                ("c".to_string(), serde_json::json!({})),
            ]
        );
    }

    #[test]
    fn partition_mixed_read_write_preserves_order_and_caps_at_four() {
        let calls = vec![
            ("r1".to_string(), serde_json::json!({})),
            ("r2".to_string(), serde_json::json!({})),
            ("r3".to_string(), serde_json::json!({})),
            ("r4".to_string(), serde_json::json!({})),
            ("r5".to_string(), serde_json::json!({})),
            ("w1".to_string(), serde_json::json!({})),
            ("r6".to_string(), serde_json::json!({})),
            ("w2".to_string(), serde_json::json!({})),
        ];
        let batches = partition_tool_call_batches(calls, |tool| tool.starts_with('r'));
        assert_eq!(batches.len(), 5);
        assert!(matches!(&batches[0], ToolExecutionBatch::ReadOnlyParallel(v) if v.len() == 4));
        assert!(matches!(&batches[1], ToolExecutionBatch::ReadOnlyParallel(v) if v.len() == 1));
        assert!(matches!(&batches[2], ToolExecutionBatch::MutatingSerial((t, _)) if t == "w1"));
        assert!(matches!(&batches[3], ToolExecutionBatch::ReadOnlyParallel(v) if v.len() == 1));
        assert!(matches!(&batches[4], ToolExecutionBatch::MutatingSerial((t, _)) if t == "w2"));
    }

    #[test]
    fn dynamic_budget_reserves_synthesis_time_and_round_ceiling() {
        let short = DynamicReactBudget::new(60_000, MAX_DYNAMIC_REACT_ROUNDS);
        assert_eq!(short.synthesis_reserve_ms(), 10_000);
        assert_eq!(short.usable_budget_ms(), 50_000);
        assert!(short.can_continue_round_at_elapsed(0, 49_999));
        assert!(!short.can_continue_round_at_elapsed(0, 50_000));
        assert!(!short.can_continue_round_at_elapsed(32, 0));

        let long = DynamicReactBudget::new(300_000, MAX_DYNAMIC_REACT_ROUNDS);
        assert_eq!(long.synthesis_reserve_ms(), 20_000);
        assert_eq!(long.usable_budget_ms(), 280_000);
        assert!(long.can_continue_round_at_elapsed(31, 279_999));
        assert!(!long.can_continue_round_at_elapsed(32, 100));
    }

    #[test]
    fn stall_breaker_triggers_on_third_canonical_identical_call() {
        let mut budget = DynamicReactBudget::with_default_rounds(120_000);
        let args_a = serde_json::json!({ "b": 2, "a": 1 });
        let args_b = serde_json::json!({ "a": 1, "b": 2 });
        let args_diff = serde_json::json!({ "a": 1, "b": 3 });

        assert!(!budget.record_call_and_check_stall("search", &args_a));
        assert!(!budget.record_call_and_check_stall("search", &args_b));
        assert!(budget.record_call_and_check_stall("search", &args_a));

        // Different call resets consecutive counter.
        assert!(!budget.record_call_and_check_stall("search", &args_diff));
        assert!(!budget.record_call_and_check_stall("search", &args_diff));
        assert!(budget.record_call_and_check_stall("search", &args_diff));
    }

    #[tokio::test]
    async fn registry_resolve_is_strictly_tenant_isolated() {
        let registry = PendingPermissionRegistry::new();
        let rx = registry
            .register(
                "tenant-alpha",
                "tenant-alpha::proj::s1",
                sample_card("req-1", "s1"),
            )
            .expect("register req-1");
        assert_eq!(
            registry
                .register(
                    "tenant-alpha",
                    "tenant-alpha::proj::s1",
                    sample_card("req-1", "s1"),
                )
                .unwrap_err(),
            "DUPLICATE_PERMISSION_REQUEST_ID"
        );

        let wrong = registry.resolve(
            "tenant-beta",
            "s1",
            "req-1",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::ApproveOnce,
                custom_answer: None,
                cancelled: false,
            },
        );
        assert!(!wrong);
        let wrong_session = registry.resolve(
            "tenant-alpha",
            "s-other",
            "req-1",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::ApproveOnce,
                custom_answer: None,
                cancelled: false,
            },
        );
        assert!(!wrong_session);
        assert_eq!(
            registry.pending_count_for_scope("tenant-alpha::proj::s1"),
            1
        );

        let right = registry.resolve(
            "tenant-alpha",
            "s1",
            "req-1",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::ApproveOnce,
                custom_answer: None,
                cancelled: false,
            },
        );
        assert!(right);
        assert_eq!(
            registry.pending_count_for_scope("tenant-alpha::proj::s1"),
            0
        );

        let received = rx.await.expect("oneshot should receive decision");
        assert_eq!(received.decision, PermissionDecisionKind::ApproveOnce);
        assert!(!received.cancelled);

        // Double-resolve must fail cleanly.
        let duplicate = registry.resolve(
            "tenant-alpha",
            "s1",
            "req-1",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::Deny,
                custom_answer: None,
                cancelled: false,
            },
        );
        assert!(!duplicate);
    }

    #[tokio::test]
    async fn registry_cancel_scope_resolves_all_waiters_and_leaves_other_scopes() {
        let registry = PendingPermissionRegistry::new();
        let rx1 = registry
            .register("t1", "t1::p1::s1", sample_card("r1", "s1"))
            .expect("register r1");
        let rx2 = registry
            .register("t1", "t1::p1::s1", sample_card("r2", "s1"))
            .expect("register r2");
        let rx_other = registry
            .register("t1", "t1::p1::s2", sample_card("r3", "s2"))
            .expect("register r3");

        assert_eq!(registry.pending_count_for_scope("t1::p1::s1"), 2);
        let cancelled = registry.cancel_scope("t1::p1::s1");
        assert_eq!(cancelled, 2);
        assert_eq!(registry.pending_count_for_scope("t1::p1::s1"), 0);
        assert_eq!(registry.pending_count_for_scope("t1::p1::s2"), 1);

        let d1 = rx1.await.expect("r1 should resolve as cancelled");
        let d2 = rx2.await.expect("r2 should resolve as cancelled");
        assert!(d1.cancelled);
        assert!(d2.cancelled);

        assert!(registry.resolve(
            "t1",
            "s2",
            "r3",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::Custom,
                custom_answer: Some("Option B".to_string()),
                cancelled: false,
            },
        ));
        let d3 = rx_other.await.expect("r3 should resolve normally");
        assert!(!d3.cancelled);
        assert_eq!(d3.custom_answer.as_deref(), Some("Option B"));
    }

    #[tokio::test]
    async fn registry_cancel_session_cancels_matching_tenant_and_session_only() {
        let registry = PendingPermissionRegistry::new();
        let rx_target = registry
            .register("tenant-a", "tenant-a::p1::s1", sample_card("c1", "s1"))
            .expect("register c1");
        let rx_other_tenant = registry
            .register("tenant-b", "tenant-b::p1::s1", sample_card("c2", "s1"))
            .expect("register c2");
        let count = registry.cancel_session("tenant-a", "s1");
        assert_eq!(count, 1);
        assert!(rx_target.await.expect("cancelled").cancelled);
        assert_eq!(registry.pending_count_for_scope("tenant-b::p1::s1"), 1);
        assert!(registry.resolve(
            "tenant-b",
            "s1",
            "c2",
            PermissionDecisionPayload {
                decision: PermissionDecisionKind::ApproveOnce,
                custom_answer: None,
                cancelled: false,
            },
        ));
        assert!(!rx_other_tenant.await.expect("approved").cancelled);
    }
}
