// @story 09.2
// @implements AC-01, AC-02, AC-03, AC-04 (Daemon /api/v1/decision/route & /api/v1/decision/audit with V21 decision_audit_log persistence)
use std::sync::Arc;

use axum::{
    body::Bytes,
    extract::{Extension, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
    Json, Router,
};
use bot_fleet::{
    is_allowed_decision_endpoint_override, DecisionCascadeClient, DecisionCascadeError,
    DecisionMode, DecisionModelId, DecisionPolicy,
};
use chrono::Utc;
use domain::decision::{
    CascadeStage, ConfidenceKind, DecisionAuditRecord, DecisionCandidate, DecisionRouteInput,
    DecisionTier, VerdictShieldOutput,
};
use domain::HarnessError;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::bot_fleet::{load_tenant_byok_credentials, shared_cooldown_tracker};
use super::byos_setup::{
    delete_byos_account_for_principal, get_byos_install_job_for_principal,
    list_byos_accounts_for_principal, run_byos_setup_for_principal,
    start_byos_install_job_for_principal, switch_byos_account_for_principal,
    update_byos_account_for_principal, ByosInstallStartRequest, ByosSetupRequest,
    SwitchByosAccountRequest, UpdateByosAccountRequest,
};
use super::legacy_specs::verify_anti_idor_with_caller;
use super::legacy_workbench_v6::{mask_secret_hint, validate_ssrf_safe_url};
use super::orchestrator::{map_actor_error_to_response, shared_write_actor_for_pool};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_human_workbench_actor, FlowPrincipal, LegacyAuthKind,
    VerifiedActorContext, VerifiedLegacyIngress,
};

const MAX_DECISION_BODY_BYTES: usize = 262_144;
const DEFAULT_AUDIT_LIMIT: i64 = 50;
const MAX_AUDIT_LIMIT: i64 = 200;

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionRouteResponseData {
    pub audit_id: String,
    pub output: VerdictShieldOutput,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionAuditListData {
    pub project_id: String,
    pub items: Vec<DecisionAuditRecord>,
    pub total_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionAuditQuery {
    pub project_id: String,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub stage: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionConfigQuery {
    #[serde(default)]
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionConfigDto {
    pub decision_mode: String,
    pub selected_decision_model: String,
    pub active_status: String,
    pub has_configured_key: bool,
    pub masked_key_hint: Option<String>,
    pub endpoint_override: Option<String>,
    #[serde(default)]
    pub allow_cross_provider_failover: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateDecisionConfigRequest {
    pub decision_mode: String,
    pub selected_decision_model: String,
    #[serde(default)]
    pub endpoint_override: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub allow_cross_provider_failover: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByosAccountsQuery {
    #[serde(default)]
    pub provider_id: Option<String>,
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

fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    field: Option<String>,
    details: Option<serde_json::Value>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.to_string(),
                field,
                request_id,
                details,
            },
        }),
    )
        .into_response()
}

fn ok_response<T: Serialize>(data: T, request_id: String) -> Response {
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

/// Strict non-legacy-Bearer auth check matching `bot_fleet.rs` / `de_runtime.rs` (defense-in-depth C-01).
fn resolve_principal<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    principal_ext: Option<&'a FlowPrincipal>,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<&'a FlowPrincipal, Response> {
    if let Some(v) = caller {
        if v.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
            return Err(error_response(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Decision Cascade routes require verified session token, loopback HMAC, or superadmin Bearer",
                None,
                None,
                request_id.to_string(),
            ));
        }
        return Ok(&v.principal);
    }
    if let Some(p) = principal_ext {
        return Ok(p);
    }
    Err(error_response(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "Missing verified authentication credentials",
        None,
        None,
        request_id.to_string(),
    ))
}

fn require_write_role(principal: &FlowPrincipal, request_id: &str) -> Result<(), Response> {
    if !matches!(
        principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    ) {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Decision routing requires editor or admin role",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn verify_project_tenant_access(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    caller: Option<&VerifiedLegacyIngress>,
    principal: &FlowPrincipal,
    request_id: &str,
) -> Result<(String, String), Response> {
    let trimmed = project_id.trim();
    let project_uuid = Uuid::parse_str(trimmed).map_err(|_| {
        error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be a valid UUID",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        )
    })?;
    let normalized_project_id = project_uuid.to_string();

    if let Some(verified) = caller {
        match verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified)) {
            Ok(_) => {}
            Err(HarnessError::ProjectNotFound { .. }) => {
                return Err(error_response(
                    StatusCode::NOT_FOUND,
                    "PROJECT_NOT_FOUND",
                    "Project not found",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
            Err(HarnessError::BoundaryViolation { .. }) => {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
            Err(_) => {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "FORBIDDEN",
                    "Project access denied",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
        }
    }

    let conn = state.registry.pool().connection().map_err(|_| {
        error_response(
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
            params![normalized_project_id],
            |r| r.get(0),
        )
        .map_err(|_| {
            error_response(
                StatusCode::NOT_FOUND,
                "PROJECT_NOT_FOUND",
                "Project not found",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            )
        })?;

    if let Some(verified) = caller {
        if matches!(
            verified.kind,
            LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
        ) && verified.principal.tenant_id.trim() != tenant_id.trim()
        {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "PROJECT_TENANT_MISMATCH",
                "Cross-tenant project access forbidden",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            ));
        }
    } else if principal.tenant_id.trim() != tenant_id.trim() {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Cross-tenant project access forbidden",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        ));
    }

    Ok((tenant_id, normalized_project_id))
}

async fn verify_project_tenant_access_async(
    state: DaemonAppState,
    project_id: String,
    headers: HeaderMap,
    caller: Option<VerifiedLegacyIngress>,
    principal: FlowPrincipal,
    request_id: String,
) -> Result<(String, String), Response> {
    let err_request_id = request_id.clone();
    tokio::task::spawn_blocking(move || {
        verify_project_tenant_access(
            &state,
            &project_id,
            &headers,
            caller.as_ref(),
            &principal,
            &request_id,
        )
    })
    .await
    .map_err(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Project tenant verification worker failed unexpectedly",
            None,
            None,
            err_request_id,
        )
    })?
}

async fn persist_decision_audit_via_actor(
    state: DaemonAppState,
    record: DecisionAuditRecord,
    request_id: String,
) -> Result<(), Response> {
    let pool_state = state.clone();
    let actor_req_id = request_id.clone();
    let actor = tokio::task::spawn_blocking(move || {
        shared_write_actor_for_pool(pool_state.registry.pool())
    })
    .await
    .map_err(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Write actor lookup worker failed unexpectedly",
            None,
            None,
            actor_req_id.clone(),
        )
    })?
    .map_err(|err| map_actor_error_to_response(err, actor_req_id))?;

    let receipt = actor
        .try_enqueue_immediate(move |tx| {
            let rubric_int: Option<i64> = record.rubric_swap_consistent.map(i64::from);
            let breaker_int: i64 = i64::from(record.breaker_tripped);
            tx.execute(
                "INSERT INTO decision_audit_log (
                    id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                    verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                    stale_file_sha256, latency_ms, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    record.id,
                    record.tenant_id,
                    record.project_id,
                    record.cascade_stage.as_db_str(),
                    record.tier_used.as_db_str(),
                    record.confidence_kind.as_db_str(),
                    record.verdict_label,
                    rubric_int,
                    i64::from(record.attempt_number),
                    breaker_int,
                    record.stale_file_sha256,
                    record.latency_ms as i64,
                    record.created_at,
                ],
            )?;
            Ok(())
        })
        .map_err(|err| map_actor_error_to_response(err, request_id.clone()))?;

    match tokio::task::spawn_blocking(move || receipt.wait()).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(err)) => Err(map_actor_error_to_response(err, request_id)),
        Err(_) => Err(error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Decision audit persistence worker failed unexpectedly",
            None,
            None,
            request_id,
        )),
    }
}

/// `POST /api/v1/decision/route`
pub async fn handle_decision_route(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    if body.len() > MAX_DECISION_BODY_BYTES {
        return error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Decision route payload exceeds 256 KiB ceiling",
            Some("body".to_string()),
            None,
            request_id,
        );
    }

    let req: DecisionRouteInput = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid decision route payload: {e}"),
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let (tenant_id, normalized_project_id) = match verify_project_tenant_access_async(
        state.clone(),
        req.project_id.clone(),
        headers.clone(),
        caller.map(|e| e.0),
        principal,
        request_id.clone(),
    )
    .await
    {
        Ok(pair) => pair,
        Err(resp) => return resp,
    };

    let policy_state = state.clone();
    let policy_tenant = tenant_id.clone();
    let policy_project = normalized_project_id.clone();
    let policy = tokio::task::spawn_blocking(move || {
        load_persisted_decision_policy(&policy_state, &policy_tenant, &policy_project)
    })
    .await
    .unwrap_or_default();

    let vault_state = state.clone();
    let tenant_for_vault = tenant_id.clone();
    let preloaded_creds = if req.stage == CascadeStage::RubricShield {
        Vec::new()
    } else {
        tokio::task::spawn_blocking(move || {
            let (creds, _) = load_tenant_byok_credentials(&vault_state, &tenant_for_vault);
            creds
        })
        .await
        .unwrap_or_default()
    };
    let creds_arc = Arc::new(preloaded_creds);
    let client = DecisionCascadeClient::new()
        .with_decision_policy(policy)
        .with_vault_lookup(Arc::new(move |_tid: &str| (*creds_arc).clone()));

    let output = match client.route(&tenant_id, &req).await {
        Ok(out) => out,
        Err(DecisionCascadeError::StaleFileConflict {
            expected_sha256,
            current_sha256,
        }) => {
            return error_response(
                StatusCode::CONFLICT,
                "STALE_FILE_OCC",
                "Artifact SHA-256 changed since decision snapshot (StaleFile OCC conflict)",
                Some("staleFileSha256".to_string()),
                Some(serde_json::json!({
                    "expectedSha256": expected_sha256,
                    "currentSha256": current_sha256,
                })),
                request_id,
            );
        }
        Err(DecisionCascadeError::InvalidInput(msg)) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &msg,
                None,
                None,
                request_id,
            );
        }
    };

    let audit_id = Uuid::new_v4().to_string();
    let normalized_stale_sha = req
        .stale_file_sha256
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase());
    let record = DecisionAuditRecord {
        id: audit_id.clone(),
        tenant_id,
        project_id: normalized_project_id,
        cascade_stage: output.cascade_stage,
        tier_used: output.tier_used,
        confidence_kind: output.confidence_kind,
        verdict_label: output.verdict_label.clone(),
        rubric_swap_consistent: output.rubric_swap_consistent,
        attempt_number: output.attempt_number,
        breaker_tripped: output.breaker_tripped,
        stale_file_sha256: normalized_stale_sha,
        latency_ms: output.latency_ms,
        created_at: Utc::now().timestamp_millis(),
    };

    if let Err(resp) =
        persist_decision_audit_via_actor(state.clone(), record, request_id.clone()).await
    {
        return resp;
    }

    ok_response(DecisionRouteResponseData { audit_id, output }, request_id)
}

/// `GET /api/v1/decision/audit`
pub async fn handle_get_decision_audit(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Query(query): Query<DecisionAuditQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };

    let (tenant_id, normalized_project_id) = match verify_project_tenant_access_async(
        state.clone(),
        query.project_id.clone(),
        headers.clone(),
        caller.map(|e| e.0),
        principal,
        request_id.clone(),
    )
    .await
    {
        Ok(pair) => pair,
        Err(resp) => return resp,
    };

    let stage_filter = match query
        .stage
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => match CascadeStage::from_db_str(raw) {
            Some(st) => Some(st),
            None => {
                return error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_REQUEST",
                    "stage must be DECISION_1, DECISION_2, or RUBRIC_SHIELD",
                    Some("stage".to_string()),
                    None,
                    request_id,
                );
            }
        },
        None => None,
    };

    let limit = query
        .limit
        .unwrap_or(DEFAULT_AUDIT_LIMIT)
        .clamp(1, MAX_AUDIT_LIMIT);
    let state_clone = state.clone();
    let project_for_resp = normalized_project_id.clone();

    let rows_res = tokio::task::spawn_blocking(
        move || -> Result<(Vec<DecisionAuditRecord>, usize), String> {
            let conn = state_clone
                .registry
                .pool()
                .connection()
                .map_err(|e| format!("pool connection failed: {e}"))?;
            let mut records = Vec::new();
            let total_count_i64: i64 = if let Some(st) = stage_filter {
                let count: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM decision_audit_log
                         WHERE tenant_id = ?1 AND project_id = ?2 AND cascade_stage = ?3",
                        params![tenant_id, normalized_project_id, st.as_db_str()],
                        |r| r.get(0),
                    )
                    .map_err(|e| format!("count query failed: {e}"))?;
                let mut stmt = conn
                    .prepare(
                        "SELECT id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                                verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                                stale_file_sha256, latency_ms, created_at
                         FROM decision_audit_log
                         WHERE tenant_id = ?1 AND project_id = ?2 AND cascade_stage = ?3
                         ORDER BY created_at DESC
                         LIMIT ?4",
                    )
                    .map_err(|e| format!("prepare failed: {e}"))?;
                let iter = stmt
                    .query_map(
                        params![tenant_id, normalized_project_id, st.as_db_str(), limit],
                        map_audit_row,
                    )
                    .map_err(|e| format!("query failed: {e}"))?;
                for row in iter {
                    records.push(row.map_err(|e| format!("row decode failed: {e}"))?);
                }
                count
            } else {
                let count: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM decision_audit_log
                         WHERE tenant_id = ?1 AND project_id = ?2",
                        params![tenant_id, normalized_project_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| format!("count query failed: {e}"))?;
                let mut stmt = conn
                    .prepare(
                        "SELECT id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                                verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                                stale_file_sha256, latency_ms, created_at
                         FROM decision_audit_log
                         WHERE tenant_id = ?1 AND project_id = ?2
                         ORDER BY created_at DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| format!("prepare failed: {e}"))?;
                let iter = stmt
                    .query_map(
                        params![tenant_id, normalized_project_id, limit],
                        map_audit_row,
                    )
                    .map_err(|e| format!("query failed: {e}"))?;
                for row in iter {
                    records.push(row.map_err(|e| format!("row decode failed: {e}"))?);
                }
                count
            };
            Ok((records, total_count_i64.max(0) as usize))
        },
    )
    .await;

    match rows_res {
        Ok(Ok((items, total_count))) => ok_response(
            DecisionAuditListData {
                project_id: project_for_resp,
                items,
                total_count,
            },
            request_id,
        ),
        Ok(Err(msg)) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            &format!("Failed querying V21 decision_audit_log: {msg}"),
            None,
            None,
            request_id,
        ),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Decision audit query worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

fn map_audit_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DecisionAuditRecord> {
    let stage_raw: String = r.get(3)?;
    let tier_raw: String = r.get(4)?;
    let conf_raw: String = r.get(5)?;
    let rubric_int: Option<i64> = r.get(7)?;
    let attempt_i64: i64 = r.get(8)?;
    let breaker_int: i64 = r.get(9)?;
    let latency_i64: i64 = r.get(11)?;

    Ok(DecisionAuditRecord {
        id: r.get(0)?,
        tenant_id: r.get(1)?,
        project_id: r.get(2)?,
        cascade_stage: CascadeStage::from_db_str(&stage_raw).unwrap_or(CascadeStage::Decision1),
        tier_used: DecisionTier::from_db_str(&tier_raw).unwrap_or(DecisionTier::HeuristicFallback),
        confidence_kind: ConfidenceKind::from_db_str(&conf_raw)
            .unwrap_or(ConfidenceKind::DeterministicFallback),
        verdict_label: r.get(6)?,
        rubric_swap_consistent: rubric_int.map(|v| v != 0),
        attempt_number: attempt_i64.clamp(1, 3) as u8,
        breaker_tripped: breaker_int != 0,
        stale_file_sha256: r.get(10)?,
        latency_ms: latency_i64.max(0) as u64,
        created_at: r.get(12)?,
    })
}

pub(crate) fn load_persisted_decision_policy(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
) -> DecisionPolicy {
    let Ok(conn) = state.registry.pool().connection() else {
        return DecisionPolicy::default();
    };
    let row: Option<(String, String, Option<String>)> = conn
        .query_row(
            "SELECT decision_mode, selected_decision_model, endpoint_override
             FROM decision_engine_prefs
             WHERE tenant_id = ?1 AND project_id IN (?2, '__global__')
             ORDER BY CASE WHEN project_id = ?2 THEN 0 ELSE 1 END
             LIMIT 1",
            params![tenant_id, project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .unwrap_or(None);

    let Some((mode_raw, model_raw, ep_opt)) = row else {
        return DecisionPolicy::default();
    };
    let decision_mode = DecisionMode::from_db_str(&mode_raw).unwrap_or(DecisionMode::LocalOnly);
    let selected_model =
        DecisionModelId::from_db_str(&model_raw).unwrap_or(DecisionModelId::TypesafeJev);
    DecisionPolicy {
        decision_mode,
        selected_model,
        endpoint_override: ep_opt
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    }
}

/// Shared Story 16.3 workflow wiring for DecisionCascadeClient (JIT Capability Arbitration,
/// Tournament Strategy Selection, QC Self-Healing & Drift Gate).
/// Respects `decision_engine_prefs` (`local_only` performs 0 outbound HTTP calls), caps external
/// calls at `<= 2,500ms` with Tier 1/3 offline fallback, and persists every run to `V21 decision_audit_log`
/// via `SqliteWriteActor`.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn execute_workflow_decision_cascade_and_audit(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    stage: CascadeStage,
    prompt: &str,
    context: &str,
    artifact_sha256: &str,
    candidates: Vec<DecisionCandidate>,
    attempt_number: u8,
) -> Option<VerdictShieldOutput> {
    let policy_state = state.clone();
    let tid = tenant_id.to_string();
    let pid = project_id.to_string();
    let (policy, creds) = tokio::task::spawn_blocking(move || {
        let p = load_persisted_decision_policy(&policy_state, &tid, &pid);
        let c = if p.decision_mode == DecisionMode::LocalOnly {
            Vec::new()
        } else {
            let (loaded, _) = load_tenant_byok_credentials(&policy_state, &tid);
            loaded
        };
        (p, c)
    })
    .await
    .unwrap_or_default();

    let creds_arc = Arc::new(creds);
    let mut client =
        DecisionCascadeClient::from_policy(policy.clone()).with_external_timeout_ms(4_500);
    if policy.decision_mode != DecisionMode::LocalOnly {
        client = client.with_vault_lookup(Arc::new(move |_tid: &str| (*creds_arc).clone()));
    }

    let trimmed_sha = artifact_sha256.trim().to_ascii_lowercase();
    let valid_sha = if trimmed_sha.len() == 64 && trimmed_sha.bytes().all(|b| b.is_ascii_hexdigit())
    {
        trimmed_sha
    } else {
        format!(
            "{:x}",
            Sha256::digest(format!("{project_id}|{prompt}|{context}").as_bytes())
        )
    };

    let concise_prompt: String = prompt.trim().chars().take(600).collect();
    let input = DecisionRouteInput {
        project_id: project_id.to_string(),
        stage,
        prompt: concise_prompt,
        context: context.to_string(),
        untrusted_artifact_sha256: valid_sha,
        attempt_number: attempt_number.clamp(1, 3),
        prior_verdicts: Vec::new(),
        stale_file_sha256: None,
        current_file_sha256: None,
        candidates,
        rubric_pair: None,
        prefer_external_tier: policy.decision_mode == DecisionMode::ThirdPartyAllowed,
    };

    let output = client.route(tenant_id, &input).await.ok()?;
    let audit_id = Uuid::new_v4().to_string();
    let record = DecisionAuditRecord {
        id: audit_id,
        tenant_id: tenant_id.to_string(),
        project_id: project_id.to_string(),
        cascade_stage: output.cascade_stage,
        tier_used: output.tier_used,
        confidence_kind: output.confidence_kind,
        verdict_label: output.verdict_label.clone(),
        rubric_swap_consistent: output.rubric_swap_consistent,
        attempt_number: output.attempt_number,
        breaker_tripped: output.breaker_tripped,
        stale_file_sha256: None,
        latency_ms: output.latency_ms,
        created_at: Utc::now().timestamp_millis(),
    };
    let _ =
        persist_decision_audit_via_actor(state.clone(), record, Uuid::new_v4().to_string()).await;
    Some(output)
}

pub(crate) fn load_cross_provider_failover_pref(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
) -> bool {
    let Ok(conn) = state.registry.pool().connection() else {
        return false;
    };
    let val: Option<i64> = conn
        .query_row(
            "SELECT allow_cross_provider_failover
             FROM decision_engine_prefs
             WHERE tenant_id = ?1 AND project_id IN (?2, '__global__')
             ORDER BY CASE WHEN project_id = ?2 THEN 0 ELSE 1 END
             LIMIT 1",
            params![tenant_id, project_id],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    val.is_some_and(|v| v != 0)
}

fn find_decision_credential(
    creds: &[bot_fleet::ByokCredential],
    model: DecisionModelId,
) -> Option<&bot_fleet::ByokCredential> {
    match model {
        DecisionModelId::TypesafeJev => creds.iter().find(|c| {
            matches!(
                c.provider_id.trim().to_ascii_lowercase().as_str(),
                "typesafe" | "typesafe_jev" | "typesafe-jev"
            )
        }),
        DecisionModelId::GeminiDecision1 => creds.iter().find(|c| {
            matches!(
                c.provider_id.trim().to_ascii_lowercase().as_str(),
                "gemini_decision_1" | "gemini-decision-1" | "google_ai_studio"
            )
        }),
    }
}

fn build_decision_config_dto(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
) -> DecisionConfigDto {
    let policy = load_persisted_decision_policy(state, tenant_id, project_id);
    let allow_cross_provider_failover =
        load_cross_provider_failover_pref(state, tenant_id, project_id);
    let (creds, _) = load_tenant_byok_credentials(state, tenant_id);
    let target_cred = find_decision_credential(&creds, policy.selected_model);
    let has_configured_key = target_cred.is_some();
    let masked_key_hint = target_cred.map(|c| mask_secret_hint(c.api_key.as_str()));
    let provider_for_cooldown = match policy.selected_model {
        DecisionModelId::TypesafeJev => "typesafe",
        DecisionModelId::GeminiDecision1 => "gemini_decision_1",
    };
    let in_cooldown = shared_cooldown_tracker()
        .remaining_cooldown_secs(tenant_id, provider_for_cooldown)
        .is_some();

    let active_status = if policy.decision_mode == DecisionMode::LocalOnly {
        "local_only_offline"
    } else if in_cooldown {
        "cooldown_429"
    } else if has_configured_key {
        "active"
    } else {
        "not_configured"
    };

    DecisionConfigDto {
        decision_mode: policy.decision_mode.as_db_str().to_string(),
        selected_decision_model: policy.selected_model.as_db_str().to_string(),
        active_status: active_status.to_string(),
        has_configured_key,
        masked_key_hint,
        endpoint_override: policy.endpoint_override,
        allow_cross_provider_failover,
    }
}

fn enforce_human_or_admin_for_decision_unlock(
    state: &DaemonAppState,
    headers: &HeaderMap,
    principal: &FlowPrincipal,
    actor_ext: Option<&VerifiedActorContext>,
    request_id: &str,
) -> Result<(), Response> {
    if is_valid_superadmin_bearer(headers)
        || matches!(
            principal.role.trim().to_ascii_lowercase().as_str(),
            "admin" | "owner"
        )
    {
        return Ok(());
    }
    if let Some(actor) = actor_ext {
        return require_human_workbench_actor(actor).map_err(|_| {
            error_response(
                StatusCode::FORBIDDEN,
                "HUMAN_APPROVAL_REQUIRED",
                "Decision Engine egress unlock, global scope, and endpointOverride require a HumanWorkbenchSession or admin role",
                None,
                None,
                request_id.to_string(),
            )
        });
    }
    for hdr_name in ["x-cowok-human-session", "x-cowok-session-token"] {
        if let Some(tok) = headers
            .get(hdr_name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Some(human_principal) = state.auth.get_valid_human_session(tok) {
                if human_principal.tenant_id == principal.tenant_id
                    && human_principal.user_id == principal.user_id
                {
                    return Ok(());
                }
            }
        }
    }
    Err(error_response(
        StatusCode::FORBIDDEN,
        "HUMAN_APPROVAL_REQUIRED",
        "Decision Engine egress unlock, global scope, and endpointOverride require a HumanWorkbenchSession or admin role",
        None,
        None,
        request_id.to_string(),
    ))
}

/// `GET /api/v1/decision/config`
pub async fn handle_get_decision_config(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Query(query): Query<DecisionConfigQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };

    let raw_proj = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "__global__")
        .map(str::to_string);

    let (tenant_id, scope_project_id) = if let Some(pid) = raw_proj {
        match verify_project_tenant_access_async(
            state.clone(),
            pid,
            headers.clone(),
            caller.map(|e| e.0),
            principal,
            request_id.clone(),
        )
        .await
        {
            Ok(pair) => pair,
            Err(resp) => return resp,
        }
    } else {
        (principal.tenant_id, "__global__".to_string())
    };

    let state_clone = state.clone();
    let dto = tokio::task::spawn_blocking(move || {
        build_decision_config_dto(&state_clone, &tenant_id, &scope_project_id)
    })
    .await;

    match dto {
        Ok(cfg) => ok_response(cfg, request_id),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Decision config reader failed",
            None,
            None,
            request_id,
        ),
    }
}

/// `PUT /api/v1/decision/config`
pub async fn handle_update_decision_config(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    actor_ext: Option<Extension<VerifiedActorContext>>,
    Json(req): Json<UpdateDecisionConfigRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }

    let Some(decision_mode) = DecisionMode::from_db_str(&req.decision_mode) else {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "decisionMode must be 'local_only' or 'third_party_allowed'",
            Some("decisionMode".to_string()),
            None,
            request_id,
        );
    };
    let Some(selected_model) = DecisionModelId::from_db_str(&req.selected_decision_model) else {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "selectedDecisionModel must be 'typesafe_jev' or 'gemini_decision_1'",
            Some("selectedDecisionModel".to_string()),
            None,
            request_id,
        );
    };
    let endpoint_override = req
        .endpoint_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref ep) = endpoint_override {
        if let Err(reason) = validate_ssrf_safe_url(ep, false) {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_ENDPOINT",
                &format!("SSRF rejected endpointOverride: {reason}"),
                Some("endpointOverride".to_string()),
                None,
                request_id,
            );
        }
        if !is_allowed_decision_endpoint_override(ep, selected_model, false) {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_ENDPOINT",
                "endpointOverride must use https:// on a trusted Decision provider domain (typesafe.ai or googleapis.com)",
                Some("endpointOverride".to_string()),
                None,
                request_id,
            );
        }
    }

    let raw_proj = req
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "__global__")
        .map(str::to_string);

    let (tenant_id, scope_project_id) = if let Some(pid) = raw_proj {
        match verify_project_tenant_access_async(
            state.clone(),
            pid,
            headers.clone(),
            caller.map(|e| e.0),
            principal.clone(),
            request_id.clone(),
        )
        .await
        {
            Ok(pair) => pair,
            Err(resp) => return resp,
        }
    } else {
        (principal.tenant_id.clone(), "__global__".to_string())
    };

    let requires_human_gate = decision_mode == DecisionMode::ThirdPartyAllowed
        || scope_project_id == "__global__"
        || endpoint_override.is_some()
        || req.allow_cross_provider_failover == Some(true);
    if requires_human_gate {
        if let Err(resp) = enforce_human_or_admin_for_decision_unlock(
            &state,
            &headers,
            &principal,
            actor_ext.as_ref().map(|e| &e.0),
            &request_id,
        ) {
            return resp;
        }
    }

    let state_for_status = state.clone();
    let tid_status = tenant_id.clone();
    let has_key_for_status = tokio::task::spawn_blocking(move || {
        let (creds, _) = load_tenant_byok_credentials(&state_for_status, &tid_status);
        find_decision_credential(&creds, selected_model).is_some()
    })
    .await
    .unwrap_or(false);
    let computed_active_status = if decision_mode == DecisionMode::LocalOnly {
        "local_only_offline"
    } else if has_key_for_status {
        "active"
    } else {
        "not_configured"
    };

    let pool_state = state.clone();
    let actor_req_id = request_id.clone();
    let actor = match tokio::task::spawn_blocking(move || {
        shared_write_actor_for_pool(pool_state.registry.pool())
    })
    .await
    {
        Ok(Ok(a)) => a,
        Ok(Err(err)) => return map_actor_error_to_response(err, actor_req_id),
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Write actor lookup failed",
                None,
                None,
                request_id,
            )
        }
    };

    let tid_write = tenant_id.clone();
    let pid_write = scope_project_id.clone();
    let mode_str = decision_mode.as_db_str().to_string();
    let model_str = selected_model.as_db_str().to_string();
    let ep_write = endpoint_override.clone();
    let active_status_owned = computed_active_status.to_string();
    let failover_opt_int: Option<i64> = req.allow_cross_provider_failover.map(i64::from);
    let now_ms = Utc::now().timestamp_millis();

    let receipt = match actor.try_enqueue_immediate(move |tx| {
        tx.execute(
            "INSERT INTO decision_engine_prefs (
                tenant_id, project_id, decision_mode, selected_decision_model,
                endpoint_override, active_status, allow_cross_provider_failover, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, COALESCE(?7, 0), ?8)
             ON CONFLICT(tenant_id, project_id) DO UPDATE SET
                decision_mode = excluded.decision_mode,
                selected_decision_model = excluded.selected_decision_model,
                endpoint_override = excluded.endpoint_override,
                active_status = excluded.active_status,
                allow_cross_provider_failover = COALESCE(?7, decision_engine_prefs.allow_cross_provider_failover),
                updated_at = excluded.updated_at",
            params![
                tid_write,
                pid_write,
                mode_str,
                model_str,
                ep_write,
                active_status_owned,
                failover_opt_int,
                now_ms
            ],
        )?;
        Ok(())
    }) {
        Ok(r) => r,
        Err(err) => return map_actor_error_to_response(err, request_id),
    };

    if let Err(resp) = match tokio::task::spawn_blocking(move || receipt.wait()).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(err)) => Err(map_actor_error_to_response(err, request_id.clone())),
        Err(_) => Err(error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Decision config write worker failed",
            None,
            None,
            request_id.clone(),
        )),
    } {
        return resp;
    }

    let state_dto = state.clone();
    let tid_dto = tenant_id;
    let pid_dto = scope_project_id;
    match tokio::task::spawn_blocking(move || {
        build_decision_config_dto(&state_dto, &tid_dto, &pid_dto)
    })
    .await
    {
        Ok(cfg) => ok_response(cfg, request_id),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Decision config readback failed",
            None,
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/byos/setup`
pub async fn handle_byos_setup(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(req): Json<ByosSetupRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    match run_byos_setup_for_principal(&state, &principal, req, &request_id).await {
        Ok(resp) => ok_response(resp, request_id),
        Err(err_resp) => err_resp,
    }
}

/// `GET /api/v1/byos/accounts`
pub async fn handle_list_byos_accounts(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Query(query): Query<ByosAccountsQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    match list_byos_accounts_for_principal(&state, &principal, query.provider_id, &request_id).await
    {
        Ok(resp) => ok_response(resp, request_id),
        Err(err_resp) => err_resp,
    }
}

/// `POST /api/v1/byos/accounts/switch`
pub async fn handle_switch_byos_account(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(req): Json<SwitchByosAccountRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    match switch_byos_account_for_principal(&state, &principal, req, &request_id).await {
        Ok(resp) => ok_response(resp, request_id),
        Err(err_resp) => err_resp,
    }
}

/// `POST /api/v1/byos/install`
pub async fn handle_start_byos_install(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Json(req): Json<ByosInstallStartRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    match start_byos_install_job_for_principal(&state, &principal, req, &request_id).await {
        Ok(job) => (
            StatusCode::ACCEPTED,
            Json(ApiSuccessEnvelope {
                ok: true,
                data: job,
                request_id,
            }),
        )
            .into_response(),
        Err(err_resp) => err_resp,
    }
}

/// `GET /api/v1/byos/install/:job_id`
pub async fn handle_get_byos_install(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Path(job_id): Path<String>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    match get_byos_install_job_for_principal(&state, &principal, &job_id, &request_id).await {
        Ok(job) => ok_response(job, request_id),
        Err(err_resp) => err_resp,
    }
}

/// `PATCH /api/v1/byos/accounts/:account_id`
pub async fn handle_update_byos_account(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Path(account_id): Path<String>,
    Json(req): Json<UpdateByosAccountRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    match update_byos_account_for_principal(&state, &principal, &account_id, req, &request_id).await
    {
        Ok(resp) => ok_response(resp, request_id),
        Err(err_resp) => err_resp,
    }
}

/// `DELETE /api/v1/byos/accounts/:account_id`
pub async fn handle_delete_byos_account(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    Path(account_id): Path<String>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    match delete_byos_account_for_principal(&state, &principal, &account_id, &request_id).await {
        Ok(resp) => ok_response(resp, request_id),
        Err(err_resp) => err_resp,
    }
}

/// Standalone Axum sub-router for Story 09.2 & Story 16.2 (`/api/v1/decision/*` & `/api/v1/byos/*`).
/// Parent Coordinator mounts this inside `crates/harness-daemon/src/routes/legacy_router.rs`.
pub fn router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/decision/route", post(handle_decision_route))
        .route("/api/v1/decision/audit", get(handle_get_decision_audit))
        .route(
            "/api/v1/decision/config",
            get(handle_get_decision_config).put(handle_update_decision_config),
        )
        .route("/api/v1/byos/install", post(handle_start_byos_install))
        .route("/api/v1/byos/install/:job_id", get(handle_get_byos_install))
        .route("/api/v1/byos/setup", post(handle_byos_setup))
        .route("/api/v1/byos/accounts", get(handle_list_byos_accounts))
        .route(
            "/api/v1/byos/accounts/:account_id",
            patch(handle_update_byos_account).delete(handle_delete_byos_account),
        )
        .route(
            "/api/v1/byos/accounts/switch",
            post(handle_switch_byos_account),
        )
}

/// Alias matching `build_bot_fleet_router` / `build_de_runtime_router` naming convention.
pub fn build_decision_router() -> Router<DaemonAppState> {
    router()
}
