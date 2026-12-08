// @story 08.7
// @implements AC-04, AC-05 (Bridge 1: POST /api/v1/learn/studio-corrections -> V18a/V20 gate_failure_ledger at hit_count >= 3, Zero-PII, HUMAN_ONLY)
use axum::{
    body::Bytes,
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::support_telemetry::{
    classify_visibility_bucket, record_harness_usage_events_nonblocking, HarnessSessionDiagDelta,
    HarnessUsageEventInput,
};
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, require_human_workbench_actor, FlowPrincipal,
    LegacyAuthKind, VerifiedActorContext, VerifiedLegacyIngress,
};
use crate::routes::DaemonAppState;
use plugin_host::learn_filter::{check_learn_smuggling_safety, compute_jev_noul_fingerprint};
use spec_registry::plugin_store::{insert_learn_card_tx, AuditReceiptInput, KnowledgeCardRow};

pub const BRIDGE1_ESCALATION_THRESHOLD: i64 = 3;
const MAX_CORRECTION_BODY_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StudioCorrectionKind {
    ChartTypeOverride,
    QaAutofixClick,
    PaletteContrastFix,
    DensityModeOverride,
    CalloutPlacementFix,
}

impl StudioCorrectionKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ChartTypeOverride => "chart_type_override",
            Self::QaAutofixClick => "qa_autofix_click",
            Self::PaletteContrastFix => "palette_contrast_fix",
            Self::DensityModeOverride => "density_mode_override",
            Self::CalloutPlacementFix => "callout_placement_fix",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordStudioCorrectionRequest {
    pub project_id: String,
    pub correction_kind: StudioCorrectionKind,
    pub signature_key: String,
    #[serde(default)]
    pub from_value: Option<String>,
    #[serde(default)]
    pub to_value: Option<String>,
    #[serde(default)]
    pub skill_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordStudioCorrectionResponse {
    pub signature_key: String,
    pub hit_count: i64,
    pub escalated_to_ledger: bool,
    pub ledger_entry_id: Option<String>,
    pub opt_out_skipped: bool,
}

#[derive(Debug)]
pub enum StudioCorrectionError {
    Validation {
        field: &'static str,
        message: String,
    },
    ProjectNotFound(String),
    Storage(String),
}

impl std::fmt::Display for StudioCorrectionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Validation { field, message } => {
                write!(f, "validation error on {field}: {message}")
            }
            Self::ProjectNotFound(msg) => write!(f, "project not found or forbidden: {msg}"),
            Self::Storage(msg) => write!(f, "storage error: {msg}"),
        }
    }
}

impl std::error::Error for StudioCorrectionError {}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
}

fn is_valid_signature_key(s: &str) -> bool {
    (3..=160).contains(&s.len())
        && s.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b':' | b'_' | b'-')
        })
}

fn is_safe_zero_pii_token(s: &str, max_len: usize) -> bool {
    !s.is_empty()
        && s.len() <= max_len
        && s.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b':' | b'_' | b'-')
        })
}

/// Validates strictly Zero-PII structural fields before any database access.
pub fn validate_studio_correction_request(
    req: &RecordStudioCorrectionRequest,
) -> Result<(), StudioCorrectionError> {
    let pid = req.project_id.trim();
    if pid.is_empty() || pid.len() > 128 {
        return Err(StudioCorrectionError::Validation {
            field: "projectId",
            message: "projectId must be 1..=128 characters".to_string(),
        });
    }
    if !is_valid_signature_key(&req.signature_key) {
        return Err(StudioCorrectionError::Validation {
            field: "signatureKey",
            message:
                "signatureKey must be 3..=160 lowercase chars matching ^[a-z0-9:_-]+$ (Zero-PII)"
                    .to_string(),
        });
    }
    if let Some(ref v) = req.from_value {
        if !is_safe_zero_pii_token(v, 64) {
            return Err(StudioCorrectionError::Validation {
                field: "fromValue",
                message: "fromValue must be a compact Zero-PII token (1..=64 safe chars)"
                    .to_string(),
            });
        }
    }
    if let Some(ref v) = req.to_value {
        if !is_safe_zero_pii_token(v, 64) {
            return Err(StudioCorrectionError::Validation {
                field: "toValue",
                message: "toValue must be a compact Zero-PII token (1..=64 safe chars)".to_string(),
            });
        }
    }
    if let Some(ref s) = req.skill_id {
        if !is_safe_zero_pii_token(s, 128) {
            return Err(StudioCorrectionError::Validation {
                field: "skillId",
                message: "skillId must be a valid skill identifier (1..=128 safe chars)"
                    .to_string(),
            });
        }
    }
    Ok(())
}

fn is_telemetry_opted_out(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT telemetry_enabled FROM telemetry_preferences ORDER BY updated_at DESC LIMIT 1",
        [],
        |r| r.get::<_, i64>(0),
    )
    .optional()
    .ok()
    .flatten()
    .is_some_and(|enabled| enabled == 0)
}

fn compute_bridge1_fingerprint(signature_key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"studio_correction_bridge1\0");
    hasher.update(signature_key.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Core Bridge 1 atomic persistence (`TransactionBehavior::Immediate`):
/// 1. Validates Zero-PII structural fields.
/// 2. Respects telemetry opt-out (`telemetry_preferences.telemetry_enabled = 0`).
/// 3. Increments `studio_correction_signals.hit_count` atomically.
/// 4. Escalates to `V18a`/`V20` `gate_failure_ledger` when `hit_count >= 3` with `HUMAN_ONLY` status (`PROPOSED`, never auto-activating skills).
pub fn record_studio_correction_in_db(
    conn: &mut Connection,
    tenant_id: &str,
    req: &RecordStudioCorrectionRequest,
) -> Result<RecordStudioCorrectionResponse, StudioCorrectionError> {
    validate_studio_correction_request(req)?;

    let now_ms = Utc::now().timestamp_millis();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

    // Always verify tenant project ownership BEFORE telemetry opt-out short-circuit
    let project_exists: Option<String> = tx
        .query_row(
            "SELECT id FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![req.project_id.trim(), tenant_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;
    if project_exists.is_none() {
        return Err(StudioCorrectionError::ProjectNotFound(
            req.project_id.clone(),
        ));
    }

    // Story 16.3 AC-03: Local `/learn` persistence (`studio_correction_signals` + `gate_failure_ledger`)
    // MUST ALWAYS run even when `telemetry_enabled = 0`. Opt-out ONLY gates outbound cloud outbox!
    let cloud_opt_out_skipped = is_telemetry_opted_out(&tx);

    let signal_id = Uuid::new_v4().to_string();
    let kind_str = req.correction_kind.as_str();
    tx.execute(
        "INSERT INTO studio_correction_signals (
            id, tenant_id, project_id, correction_kind, signature_key,
            from_value, to_value, skill_id, hit_count, escalated_ledger_id,
            first_seen_at, last_seen_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, NULL, ?9, ?9)
         ON CONFLICT(tenant_id, project_id, signature_key) DO UPDATE SET
            hit_count = studio_correction_signals.hit_count + 1,
            from_value = COALESCE(excluded.from_value, studio_correction_signals.from_value),
            to_value = COALESCE(excluded.to_value, studio_correction_signals.to_value),
            skill_id = COALESCE(excluded.skill_id, studio_correction_signals.skill_id),
            last_seen_at = excluded.last_seen_at",
        params![
            signal_id,
            tenant_id,
            req.project_id.trim(),
            kind_str,
            req.signature_key,
            req.from_value,
            req.to_value,
            req.skill_id,
            now_ms,
        ],
    )
    .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

    let (row_id, hit_count, mut ledger_entry_id): (String, i64, Option<String>) = tx
        .query_row(
            "SELECT id, hit_count, escalated_ledger_id \
             FROM studio_correction_signals \
             WHERE tenant_id = ?1 AND project_id = ?2 AND signature_key = ?3",
            params![tenant_id, req.project_id.trim(), req.signature_key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

    let mut escalated_to_ledger = ledger_entry_id.is_some();

    if hit_count >= BRIDGE1_ESCALATION_THRESHOLD && ledger_entry_id.is_none() {
        let fingerprint = compute_bridge1_fingerprint(&req.signature_key);
        let new_ledger_id = Uuid::new_v4().to_string();
        let rule_id = format!("bridge1:{kind_str}");
        let sample_msg = format!(
            "source=studio_correction_bridge1 approval_policy=HUMAN_ONLY signature={} skill={}",
            req.signature_key,
            req.skill_id.as_deref().unwrap_or("data-viz-storyteller")
        );
        tx.execute(
            "INSERT INTO gate_failure_ledger (
                id, tenant_id, project_id, rule_id, fingerprint_sha256,
                sample_message, hit_count, slpr_score, promoted_card_id, status, last_seen_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0.0, NULL, 'PROPOSED', ?8)
             ON CONFLICT(tenant_id, project_id, fingerprint_sha256) DO UPDATE SET
                hit_count = MAX(gate_failure_ledger.hit_count, excluded.hit_count),
                status = CASE WHEN gate_failure_ledger.status = 'ACCUMULATING' THEN 'PROPOSED' ELSE gate_failure_ledger.status END,
                last_seen_at = excluded.last_seen_at",
            params![
                new_ledger_id,
                tenant_id,
                req.project_id.trim(),
                rule_id,
                fingerprint,
                sample_msg,
                hit_count,
                now_ms,
            ],
        )
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

        let actual_ledger_id: String = tx
            .query_row(
                "SELECT id FROM gate_failure_ledger \
                 WHERE tenant_id = ?1 AND project_id = ?2 AND fingerprint_sha256 = ?3",
                params![tenant_id, req.project_id.trim(), fingerprint],
                |r| r.get(0),
            )
            .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

        tx.execute(
            "UPDATE studio_correction_signals SET escalated_ledger_id = ?1 WHERE id = ?2",
            params![actual_ledger_id, row_id],
        )
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

        ledger_entry_id = Some(actual_ledger_id);
        escalated_to_ledger = true;
    }

    tx.commit()
        .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;

    Ok(RecordStudioCorrectionResponse {
        signature_key: req.signature_key.clone(),
        hit_count,
        escalated_to_ledger,
        ledger_entry_id,
        opt_out_skipped: cloud_opt_out_skipped,
    })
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

fn json_ok<T: Serialize>(data: T, request_id: String) -> Response {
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

fn json_err(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
    field: Option<&str>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.into(),
                field: field.map(str::to_string),
                request_id,
            },
        }),
    )
        .into_response()
}

fn extract_principal_strict(
    headers: &HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    request_id: &str,
) -> Result<FlowPrincipal, Response> {
    if let Some(Extension(principal)) = flow_principal {
        return Ok(principal);
    }
    if let Some(Extension(legacy)) = legacy_ingress {
        if legacy.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
            return Err(json_err(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Legacy bearer authentication is not permitted on studio-corrections endpoint",
                None,
                request_id.to_string(),
            ));
        }
        return Ok(legacy.principal);
    }
    Err(json_err(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "Missing verified authentication credentials",
        None,
        request_id.to_string(),
    ))
}

fn enforce_human_workbench_or_superadmin(
    state: &DaemonAppState,
    headers: &HeaderMap,
    principal: &FlowPrincipal,
    actor_ext: Option<&VerifiedActorContext>,
    request_id: &str,
) -> Result<(), Response> {
    if is_valid_superadmin_bearer(headers) {
        return Ok(());
    }
    if let Some(actor) = actor_ext {
        return require_human_workbench_actor(actor);
    }
    if let Some(human_tok) = headers
        .get("x-cowok-human-session")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some(human_principal) = state.auth.get_valid_human_session(human_tok) {
            if human_principal.tenant_id == principal.tenant_id
                && human_principal.user_id == principal.user_id
            {
                return Ok(());
            }
        }
    }
    if let Some(sess_tok) = headers
        .get("x-cowok-session-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some(human_principal) = state.auth.get_valid_human_session(sess_tok) {
            if human_principal.tenant_id == principal.tenant_id
                && human_principal.user_id == principal.user_id
            {
                return Ok(());
            }
        }
    }
    Err(json_err(
        StatusCode::FORBIDDEN,
        "HUMAN_APPROVAL_REQUIRED",
        "Bridge 1 studio corrections require an interactive HumanWorkbenchSession (AgentHmac/McpClient tokens are denied)",
        None,
        request_id.to_string(),
    ))
}

/// `POST /api/v1/learn/studio-corrections`
pub async fn handle_record_studio_correction(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    actor_ext: Option<Extension<VerifiedActorContext>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }
    if let Err(resp) = enforce_human_workbench_or_superadmin(
        &state,
        &headers,
        &principal,
        actor_ext.as_ref().map(|e| &e.0),
        &request_id,
    ) {
        return resp;
    }
    if body.len() > MAX_CORRECTION_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Studio correction payload exceeds 8 KiB ceiling",
            Some("body"),
            request_id,
        );
    }
    let req: RecordStudioCorrectionRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid /learn/studio-corrections JSON payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };

    let tenant_id = principal.tenant_id.clone();
    let pool = state.registry.pool().clone();
    let res = tokio::task::spawn_blocking(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| StudioCorrectionError::Storage(e.to_string()))?;
        record_studio_correction_in_db(&mut conn, &tenant_id, &req)
    })
    .await;

    match res {
        Ok(Ok(outcome)) => json_ok(outcome, request_id),
        Ok(Err(StudioCorrectionError::Validation { field, message })) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            message,
            Some(field),
            request_id,
        ),
        Ok(Err(StudioCorrectionError::ProjectNotFound(_))) => json_err(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found for caller tenant",
            Some("projectId"),
            request_id,
        ),
        Ok(Err(StudioCorrectionError::Storage(msg))) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            msg,
            None,
            request_id,
        ),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Studio correction worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

pub fn router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/learn/studio-corrections",
            post(handle_record_studio_correction),
        )
        .route(
            "/api/v1/learn/propose-from-chat",
            post(handle_propose_learn_from_chat),
        )
}

pub fn build_learn_studio_corrections_router() -> Router<DaemonAppState> {
    router()
}

// ============================================================================
// Story 16.3 AC-03: POST /api/v1/learn/propose-from-chat
// ============================================================================

const LEARN_PROPOSE_COOLDOWN_SECS: i64 = 86_400;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposeLearnFromChatRequest {
    pub project_id: String,
    #[serde(alias = "insight")]
    pub content: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub source_trigger: Option<String>,
    #[serde(default)]
    pub source_evidence: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposeLearnFromChatData {
    pub card_id: String,
    pub status: String,
    pub deduplicated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

fn normalize_learn_category(raw: Option<&str>) -> Result<&'static str, StudioCorrectionError> {
    let val = raw.unwrap_or("LESSON").trim().to_ascii_uppercase();
    match val.as_str() {
        "RULE" => Ok("RULE"),
        "ANTI_PATTERN" => Ok("ANTI_PATTERN"),
        "PATTERN" => Ok("PATTERN"),
        "LESSON" => Ok("LESSON"),
        "FLOW" => Ok("FLOW"),
        _ => Err(StudioCorrectionError::Validation {
            field: "category",
            message: "category must be RULE | ANTI_PATTERN | PATTERN | LESSON | FLOW".to_string(),
        }),
    }
}

/// `POST /api/v1/learn/propose-from-chat`
/// Runs `learn_filter.rs` (`check_learn_smuggling_safety` + `compute_jev_noul_fingerprint`)
/// + 24h cooldown dedupe -> inserts `PROPOSED` card into `knowledge_cards` (`HUMAN_ONLY` review).
pub async fn handle_propose_learn_from_chat(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }
    if body.len() > MAX_CORRECTION_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "/learn payload exceeds 8 KiB ceiling",
            Some("body"),
            request_id,
        );
    }
    let req: ProposeLearnFromChatRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid /learn/propose-from-chat JSON payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };
    let project_id = req.project_id.trim().to_string();
    let content = req.content.trim().to_string();
    if project_id.is_empty() || project_id.len() > 128 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be 1..=128 characters",
            Some("projectId"),
            request_id,
        );
    }
    if content.chars().count() < 3 || content.chars().count() > 4096 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "content/insight must be 3..=4096 characters",
            Some("content"),
            request_id,
        );
    }
    let category = match normalize_learn_category(req.category.as_deref()) {
        Ok(c) => c.to_string(),
        Err(StudioCorrectionError::Validation { field, message }) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                message,
                Some(field),
                request_id,
            );
        }
        Err(_) => "LESSON".to_string(),
    };
    let source_trigger = req
        .source_trigger
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("chat_slash_learn")
        .to_string();
    let raw_evidence = req
        .source_evidence
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&source_trigger)
        .to_string();

    if let Err(err) = check_learn_smuggling_safety(&content)
        .and_then(|()| check_learn_smuggling_safety(&raw_evidence))
        .and_then(|()| check_learn_smuggling_safety(&source_trigger))
    {
        return json_err(
            StatusCode::BAD_REQUEST,
            "PROMPT_INJECTION_BLOCKED",
            err.to_string(),
            Some("content"),
            request_id,
        );
    }

    let (_normalized_noul, fp_sha256) = compute_jev_noul_fingerprint(&category, &content);
    let title_preview: String = content
        .lines()
        .next()
        .unwrap_or(&content)
        .chars()
        .take(96)
        .collect::<String>()
        .trim()
        .to_string();
    let content_sha256 = plugin_host::compute_card_content_sha256(&title_preview, &content);
    let short_fp: String = fp_sha256.chars().take(16).collect();
    let fp_marker = format!("[fp:{short_fp}]");
    let source_evidence = format!("{raw_evidence} trigger={source_trigger} {fp_marker}")
        .chars()
        .take(512)
        .collect::<String>();

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let requested_session_id = req
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let cid_corr = request_id.clone();
    let checker_id = principal.user_id.clone();

    let res = tokio::task::spawn_blocking(move || -> Result<ProposeLearnFromChatData, (StatusCode, &'static str, String)> {
        let now_s = Utc::now().timestamp();
        let cooldown_cutoff = now_s - LEARN_PROPOSE_COOLDOWN_SECS;
        {
            let conn = pool
                .connection()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
            let owned: Option<String> = conn
                .query_row(
                    "SELECT id FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
                    params![project_id, tenant_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
            if owned.is_none() {
                return Err((
                    StatusCode::NOT_FOUND,
                    "PROJECT_NOT_FOUND",
                    "Project not found for caller tenant".to_string(),
                ));
            }

            let like_fp = format!("%{fp_marker}%");
            let existing: Option<String> = conn
                .query_row(
                    "SELECT id FROM knowledge_cards
                     WHERE tenant_id = ?1 AND project_id = ?2
                       AND status != 'REJECTED'
                       AND created_at >= ?3
                       AND (content_sha256 = ?4 OR source_evidence LIKE ?5)
                     ORDER BY created_at DESC LIMIT 1",
                    params![tenant_id, project_id, cooldown_cutoff, content_sha256, like_fp],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
            if let Some(existing_id) = existing {
                return Ok(ProposeLearnFromChatData {
                    card_id: existing_id,
                    status: "PROPOSED".to_string(),
                    deduplicated: true,
                    reason: Some("24h_cooldown_deduplicated".to_string()),
                });
            }
        }

        let card_id = format!("card-{}", Uuid::new_v4());
        let session_id = requested_session_id
            .unwrap_or_else(|| format!("chat-learn:{card_id}"));
        let row = KnowledgeCardRow {
            id: card_id.clone(),
            tenant_id: tenant_id.clone(),
            project_id: project_id.clone(),
            idempotency_key: Some(format!("chat-learn:{short_fp}:{}", now_s / LEARN_PROPOSE_COOLDOWN_SECS)),
            category,
            title: title_preview,
            content,
            content_sha256,
            source_evidence,
            status: "PROPOSED".to_string(),
            revision: 1,
            reviewed_by: None,
            decision_reason: None,
            created_at: now_s,
            accepted_at: None,
            applied_count: 0,
        };
        let audit = AuditReceiptInput {
            tenant_id: &row.tenant_id,
            project_id: &row.project_id,
            correlation_id: &cid_corr,
            gate_name: "learn_propose_from_chat",
            passed: true,
            checker_id: &checker_id,
            target_id: &row.id,
            action: "PROPOSE",
            revision: 1,
            fencing_token: 0,
            reason_code: "PROPOSED",
        };
        let inserted = insert_learn_card_tx(&pool, &row, Some(&audit))
            .map_err(|e| (StatusCode::CONFLICT, "LEARN_ERROR", e.to_string()))?;

        let card_tokens = (domain::token_budget::count_exact_bpe_tokens(&row.content) as i64).max(1);
        record_harness_usage_events_nonblocking(
            &pool,
            vec![HarnessUsageEventInput {
                tenant_id,
                project_id,
                session_id: session_id.clone(),
                stage_name: "DISCOVER".to_string(),
                entity_kind: "lesson".to_string(),
                entity_id: format!("learn:{}", inserted.id),
                visibility_bucket: classify_visibility_bucket(&format!("learn:{}", inserted.id)).to_string(),
                jit_hit_kind: "first_try_hit".to_string(),
                applied_to_output: 1,
                tokens_in: card_tokens,
                tokens_out: 0,
                cached_tokens: 0,
                latency_ms: 0,
            }],
            Some(HarnessSessionDiagDelta {
                session_id,
                tenant_id: inserted.tenant_id.clone(),
                project_id: inserted.project_id.clone(),
                adapter_kind: "chat_learn".to_string(),
                model_family: "human_feedback".to_string(),
                decision_tier_used: "LOCAL_FTS5_BM25".to_string(),
                delta_turns: 0,
                delta_drift_turns: 0,
                delta_drift_steps: 0,
                delta_groping_count: 0,
                delta_user_correction_turns: 1,
                delta_qc_retry_count: 0,
                cache_hit_ratio_bp: 0,
                is_stateless_cli_probe: false,
            }),
        );

        Ok(ProposeLearnFromChatData {
            card_id: inserted.id,
            status: "PROPOSED".to_string(),
            deduplicated: false,
            reason: None,
        })
    })
    .await;

    match res {
        Ok(Ok(data)) => json_ok(data, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, None, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Chat /learn worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}
