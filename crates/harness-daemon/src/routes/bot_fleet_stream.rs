// @story 04.4, 11.1
// @implements Wave 2 Live Bot-Fleet SSE Execution Stream & Safe-Checkpoint Steer Queue
use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use axum::{
    extract::{Extension, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        Response,
    },
    Json,
};
use bot_fleet::validate_session_id;
use chrono::Utc;
use futures_util::stream::Stream;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::daemon_auth::{FlowPrincipal, VerifiedLegacyIngress};
use crate::routes::DaemonAppState;

use super::bot_fleet::{
    error_response, extract_request_id, ok_response, require_write_role, resolve_principal,
    verify_project_access,
};

const MAX_STEER_QUEUE_PER_SCOPE: usize = 8;
const MAX_STEER_TEXT_CHARS: usize = 4000;
const CHANNEL_CAPACITY: usize = 128;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFleetStreamEvent {
    pub event_type: String,
    pub execution_id: String,
    pub session_id: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adapter_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activated_skills: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steer_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_card: Option<serde_json::Value>,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedSteerItem {
    pub id: String,
    pub text: String,
    pub created_at_ms: i64,
}

#[derive(Default)]
pub struct BotFleetLiveHub {
    channels: Mutex<HashMap<String, broadcast::Sender<BotFleetStreamEvent>>>,
    steers: Mutex<HashMap<String, Vec<QueuedSteerItem>>>,
}

static LIVE_HUB: OnceLock<BotFleetLiveHub> = OnceLock::new();

pub fn bot_fleet_live_hub() -> &'static BotFleetLiveHub {
    LIVE_HUB.get_or_init(BotFleetLiveHub::default)
}

pub fn live_scope_key(tenant_id: &str, project_id: &str, session_id: &str) -> String {
    let pid = if project_id.trim().is_empty() {
        "standalone"
    } else {
        project_id.trim()
    };
    format!("{}::{}::{}", tenant_id.trim(), pid, session_id.trim())
}

/// Canonical live SSE/cancel scope key that normalizes empty/`"standalone"` raw project IDs
/// identically across `POST /execute`, `POST /cancel`, and `GET /stream`.
pub fn canonical_live_scope_key(
    tenant_id: &str,
    raw_project_id: Option<&str>,
    session_id: &str,
) -> String {
    let normalized = raw_project_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "standalone")
        .unwrap_or("standalone");
    live_scope_key(tenant_id, normalized, session_id)
}

#[derive(Clone)]
struct ActiveBotFleetRunEntry {
    execution_id: String,
    cancel_flag: Arc<AtomicBool>,
    child_pgid: Arc<AtomicI32>,
    done_notify: Arc<tokio::sync::Notify>,
}

/// Registry of active BYOS/BYOK bot-fleet executions per `(tenant_id, session_id)` so
/// `/api/v1/bot-fleet/cancel` and `/api/v1/chat-sessions/:sid/rewind` can cooperatively cancel
/// and immediately signal `-PGID` before awaiting cleanup.
#[derive(Clone, Default)]
pub struct ActiveBotFleetRunRegistry {
    runs: Arc<Mutex<HashMap<String, ActiveBotFleetRunEntry>>>,
}

pub struct ActiveBotFleetRunGuard {
    registry: ActiveBotFleetRunRegistry,
    key: String,
    execution_id: String,
    done_notify: Arc<tokio::sync::Notify>,
}

impl Drop for ActiveBotFleetRunGuard {
    fn drop(&mut self) {
        {
            let mut guard = self.registry.runs.lock().unwrap_or_else(|e| e.into_inner());
            if guard
                .get(&self.key)
                .is_some_and(|e| e.execution_id == self.execution_id)
            {
                guard.remove(&self.key);
            }
        }
        self.done_notify.notify_waiters();
    }
}

pub struct ActiveBotFleetCancelReceipt {
    pub execution_id: String,
    pub killed_pgid: Option<i32>,
    pub done_notify: Arc<tokio::sync::Notify>,
}

impl ActiveBotFleetRunRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn key(tenant_id: &str, session_id: &str) -> String {
        format!("{}::{}", tenant_id.trim(), session_id.trim())
    }

    pub fn register(
        &self,
        tenant_id: &str,
        session_id: &str,
        execution_id: &str,
    ) -> (Arc<AtomicBool>, Arc<AtomicI32>, ActiveBotFleetRunGuard) {
        let key = Self::key(tenant_id, session_id);
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let child_pgid = Arc::new(AtomicI32::new(0));
        let done_notify = Arc::new(tokio::sync::Notify::new());
        let entry = ActiveBotFleetRunEntry {
            execution_id: execution_id.to_string(),
            cancel_flag: Arc::clone(&cancel_flag),
            child_pgid: Arc::clone(&child_pgid),
            done_notify: Arc::clone(&done_notify),
        };
        let displaced_pgid = {
            let mut guard = self.runs.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(prev) = guard.insert(key.clone(), entry) {
                prev.cancel_flag.store(true, Ordering::SeqCst);
                prev.child_pgid.load(Ordering::SeqCst)
            } else {
                0
            }
        };
        if displaced_pgid > 0 {
            #[cfg(unix)]
            {
                // SAFETY: `displaced_pgid > 0` is the isolated process group ID spawned with `.process_group(0)`.
                let _ = unsafe { libc::kill(-displaced_pgid, libc::SIGTERM) };
                // SAFETY: `displaced_pgid > 0` is the isolated process group ID spawned with `.process_group(0)`.
                let _ = unsafe { libc::kill(-displaced_pgid, libc::SIGKILL) };
            }
        }
        let drop_guard = ActiveBotFleetRunGuard {
            registry: self.clone(),
            key,
            execution_id: execution_id.to_string(),
            done_notify,
        };
        (cancel_flag, child_pgid, drop_guard)
    }

    pub fn cancel_session(
        &self,
        tenant_id: &str,
        session_id: &str,
    ) -> Option<ActiveBotFleetCancelReceipt> {
        let key = Self::key(tenant_id, session_id);
        let entry = {
            let guard = self.runs.lock().unwrap_or_else(|e| e.into_inner());
            guard.get(&key).cloned()
        }?;
        entry.cancel_flag.store(true, Ordering::SeqCst);
        let pgid = entry.child_pgid.load(Ordering::SeqCst);
        let killed_pgid = if pgid > 0 {
            #[cfg(unix)]
            {
                // SAFETY: `pgid > 0` is the isolated process group ID spawned with `.process_group(0)`.
                let _ = unsafe { libc::kill(-pgid, libc::SIGTERM) };
                // SAFETY: `pgid > 0` is the isolated process group ID spawned with `.process_group(0)`.
                let _ = unsafe { libc::kill(-pgid, libc::SIGKILL) };
            }
            Some(pgid)
        } else {
            None
        };
        Some(ActiveBotFleetCancelReceipt {
            execution_id: entry.execution_id,
            killed_pgid,
            done_notify: entry.done_notify,
        })
    }
}

impl BotFleetLiveHub {
    pub fn subscribe(&self, scope_key: &str) -> broadcast::Receiver<BotFleetStreamEvent> {
        let mut guard = self.channels.lock().unwrap_or_else(|e| e.into_inner());
        let tx = guard
            .entry(scope_key.to_string())
            .or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0);
        tx.subscribe()
    }

    pub fn publish(&self, scope_key: &str, event: BotFleetStreamEvent) {
        let sender_opt = {
            let guard = self.channels.lock().unwrap_or_else(|e| e.into_inner());
            guard.get(scope_key).cloned()
        };
        if let Some(tx) = sender_opt {
            let _ = tx.send(event);
        }
    }

    pub fn enqueue_steer(
        &self,
        scope_key: &str,
        id: String,
        text: String,
    ) -> Result<usize, &'static str> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err("steer text must be non-empty");
        }
        let clipped: String = trimmed.chars().take(MAX_STEER_TEXT_CHARS).collect();
        let mut guard = self.steers.lock().unwrap_or_else(|e| e.into_inner());
        let q = guard.entry(scope_key.to_string()).or_default();
        if let Some(existing) = q.iter_mut().find(|item| item.id == id) {
            existing.text = clipped;
            return Ok(q.len());
        }
        if q.len() >= MAX_STEER_QUEUE_PER_SCOPE {
            return Err("steer queue full (max 8 items per session)");
        }
        q.push(QueuedSteerItem {
            id,
            text: clipped,
            created_at_ms: Utc::now().timestamp_millis(),
        });
        Ok(q.len())
    }

    pub fn remove_steer(&self, scope_key: &str, id: &str) -> bool {
        let mut guard = self.steers.lock().unwrap_or_else(|e| e.into_inner());
        let Some(q) = guard.get_mut(scope_key) else {
            return false;
        };
        let before = q.len();
        q.retain(|item| item.id != id);
        let removed = q.len() != before;
        if q.is_empty() {
            guard.remove(scope_key);
        }
        removed
    }

    pub fn drain_steer(&self, scope_key: &str) -> Vec<QueuedSteerItem> {
        let mut guard = self.steers.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(scope_key).unwrap_or_default()
    }
}

pub fn emit_live_event(scope_key: &str, event: BotFleetStreamEvent) {
    bot_fleet_live_hub().publish(scope_key, event);
}

#[allow(clippy::too_many_arguments)]
pub fn emit_waiting_for_slot_event(
    scope_key: &str,
    execution_id: &str,
    session_id: &str,
    project_id: &str,
    adapter_id: &str,
    profile_key: &str,
    waited_ms: u64,
) {
    emit_live_event(
        scope_key,
        BotFleetStreamEvent {
            event_type: "waiting_for_slot".to_string(),
            execution_id: execution_id.to_string(),
            session_id: session_id.to_string(),
            project_id: project_id.to_string(),
            focus: Some(format!(
                "Đang chờ slot thực thi cho {adapter_id} ({profile_key})..."
            )),
            adapter_id: Some(adapter_id.to_string()),
            tool_name: Some(adapter_id.to_string()),
            summary: Some(format!(
                "Waiting for BYOS adapter slot ({adapter_id}/{profile_key})"
            )),
            delta: None,
            duration_ms: Some(waited_ms),
            activated_skills: None,
            steer_ids: None,
            permission_card: None,
            timestamp_ms: Utc::now().timestamp_millis(),
        },
    );
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamBotFleetQuery {
    pub session_id: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteerEnqueuePayload {
    pub session_id: String,
    pub project_id: Option<String>,
    pub id: String,
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteerDeletePayload {
    pub session_id: String,
    pub project_id: Option<String>,
    pub id: String,
}

struct ScopeLookupContext<'a> {
    state: &'a DaemonAppState,
    headers: &'a HeaderMap,
    caller: Option<&'a VerifiedLegacyIngress>,
    principal_ext: Option<&'a FlowPrincipal>,
    request_id: &'a str,
}

fn resolve_scope_for_request(
    ctx: ScopeLookupContext<'_>,
    raw_session_id: &str,
    raw_project_id: Option<&str>,
    require_writer: bool,
) -> Result<(String, String, String), Response> {
    let principal = resolve_principal(ctx.caller, ctx.principal_ext, ctx.headers, ctx.request_id)?;
    if require_writer {
        require_write_role(principal, ctx.request_id)?;
    }
    let safe_sid = validate_session_id(raw_session_id).map_err(|_| {
        error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "sessionId must match ^[A-Za-z0-9._-]+$ without '..'",
            Some("sessionId".to_string()),
            None,
            ctx.request_id.to_string(),
        )
    })?;
    let trimmed_pid = raw_project_id.map(str::trim).filter(|s| !s.is_empty());
    let (tenant_id, resolved_pid) = match trimmed_pid {
        Some(pid) if pid != "standalone" => {
            let tid = verify_project_access(
                ctx.state,
                pid,
                ctx.headers,
                ctx.caller,
                principal,
                ctx.request_id,
            )?;
            (tid, pid.to_string())
        }
        _ => (principal.tenant_id.clone(), "standalone".to_string()),
    };
    let scope = canonical_live_scope_key(&tenant_id, Some(&resolved_pid), &safe_sid);
    Ok((scope, safe_sid, resolved_pid))
}

/// `GET /api/v1/bot-fleet/stream?sessionId=...&projectId=...`
pub async fn handle_stream_bot_fleet_events(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Query(q): Query<StreamBotFleetQuery>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, Response> {
    let request_id = extract_request_id(&headers);
    let raw_sid = q.session_id.as_deref().unwrap_or("session-1");
    let (scope_key, _, _) = resolve_scope_for_request(
        ScopeLookupContext {
            state: &state,
            headers: &headers,
            caller: caller.as_ref().map(|e| &e.0),
            principal_ext: principal_ext.as_ref().map(|e| &e.0),
            request_id: &request_id,
        },
        raw_sid,
        q.project_id.as_deref(),
        false,
    )?;

    let rx = bot_fleet_live_hub().subscribe(&scope_key);
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let json_data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".to_string());
                    let sse_ev = Event::default().event(&ev.event_type).data(json_data);
                    return Some((Ok(sse_ev), rx));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });

    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}

/// `POST /api/v1/bot-fleet/steer`
pub async fn handle_post_bot_fleet_steer(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(body): Json<SteerEnqueuePayload>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (scope_key, _, _) = match resolve_scope_for_request(
        ScopeLookupContext {
            state: &state,
            headers: &headers,
            caller: caller.as_ref().map(|e| &e.0),
            principal_ext: principal_ext.as_ref().map(|e| &e.0),
            request_id: &request_id,
        },
        &body.session_id,
        body.project_id.as_deref(),
        true,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let clean_id = body.id.trim();
    if clean_id.is_empty() || clean_id.len() > 128 {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "id must be 1..=128 characters",
            Some("id".to_string()),
            None,
            request_id,
        );
    }
    match bot_fleet_live_hub().enqueue_steer(&scope_key, clean_id.to_string(), body.text) {
        Ok(queued_count) => ok_response(
            serde_json::json!({ "queuedCount": queued_count }),
            request_id,
        ),
        Err(msg) => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "STEER_QUEUE_ERROR",
            msg,
            Some("text".to_string()),
            None,
            request_id,
        ),
    }
}

/// `DELETE /api/v1/bot-fleet/steer`
pub async fn handle_delete_bot_fleet_steer(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(body): Json<SteerDeletePayload>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (scope_key, _, _) = match resolve_scope_for_request(
        ScopeLookupContext {
            state: &state,
            headers: &headers,
            caller: caller.as_ref().map(|e| &e.0),
            principal_ext: principal_ext.as_ref().map(|e| &e.0),
            request_id: &request_id,
        },
        &body.session_id,
        body.project_id.as_deref(),
        true,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };
    let removed = bot_fleet_live_hub().remove_steer(&scope_key, body.id.trim());
    ok_response(serde_json::json!({ "removed": removed }), request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_hub_isolates_scopes_publishes_events_and_drains_steers_fifo() {
        let hub = BotFleetLiveHub::default();
        let scope_a = live_scope_key("tenant-1", "proj-a", "sess-1");
        let scope_b = live_scope_key("tenant-2", "proj-a", "sess-1");

        let mut rx_a = hub.subscribe(&scope_a);
        let mut rx_b = hub.subscribe(&scope_b);

        hub.publish(
            &scope_a,
            BotFleetStreamEvent {
                event_type: "focus.updated".to_string(),
                execution_id: "exec-1".to_string(),
                session_id: "sess-1".to_string(),
                project_id: "proj-a".to_string(),
                focus: Some("Đang phân tích cấu trúc app...".to_string()),
                adapter_id: None,
                tool_name: None,
                summary: None,
                delta: None,
                duration_ms: None,
                activated_skills: Some(vec!["map-userflow".to_string()]),
                steer_ids: None,
                permission_card: None,
                timestamp_ms: 1000,
            },
        );

        let ev_a = rx_a.try_recv().expect("scope_a receives event");
        assert_eq!(ev_a.event_type, "focus.updated");
        assert!(rx_b.try_recv().is_err(), "scope_b must stay isolated");

        assert_eq!(
            hub.enqueue_steer(&scope_a, "st-1".into(), "  Focus on studio first  ".into()),
            Ok(1)
        );
        assert_eq!(
            hub.enqueue_steer(&scope_a, "st-2".into(), "Add brand vault group".into()),
            Ok(2)
        );
        assert!(hub.remove_steer(&scope_a, "st-1"));
        assert!(!hub.remove_steer(&scope_a, "missing"));

        let drained = hub.drain_steer(&scope_a);
        assert_eq!(drained.len(), 1);
        assert_eq!(drained[0].id, "st-2");
        assert_eq!(drained[0].text, "Add brand vault group");
        assert!(hub.drain_steer(&scope_a).is_empty());
        assert!(hub.drain_steer(&scope_b).is_empty());
    }
}
