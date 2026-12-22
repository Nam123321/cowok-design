// @story 14.1
// @implements AC-01, AC-02, AC-03, AC-04 (Daemon HTTP routes for /api/v1/support/tickets, /api/v1/telemetry/events, /api/v1/telemetry/preferences)
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU64, Ordering};

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::SqlitePool;
use uuid::Uuid;

use super::orchestrator::shared_write_actor_for_pool;
use super::telemetry_pii::{scrub_json_server_pii, scrub_server_pii};
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};
use crate::routes::DaemonAppState;
use crate::support_edge::{
    create_support_ticket_for_tenant, enqueue_telemetry_event_for_tenant,
    get_telemetry_preferences_for_tenant, list_support_tickets_for_tenant,
    read_support_ticket_attachment_for_tenant, scrub_json_value, scrub_zero_pii,
    set_telemetry_preferences_for_tenant, CreateSupportTicketInput, EnqueueTelemetryInput,
    LocalSupportTicketDto, SupportEdgeError, TelemetryEnvOverride,
};

const MAX_SUPPORT_TICKET_BODY_BYTES: usize = 8 * 1024 * 1024;
const SUPPORT_TICKET_ROUTE_BODY_LIMIT: usize = MAX_SUPPORT_TICKET_BODY_BYTES + 64 * 1024;
const MAX_TELEMETRY_EVENT_BODY_BYTES: usize = 64 * 1024;
const MAX_TELEMETRY_PREFS_BODY_BYTES: usize = 4 * 1024;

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SupportTicketListPayload {
    tickets: Vec<LocalSupportTicketDto>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListSupportTicketsQuery {
    #[serde(default = "default_tickets_limit")]
    pub limit: usize,
}

fn default_tickets_limit() -> usize {
    50
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateTelemetryPreferencesBody {
    pub telemetry_enabled: bool,
}

pub(crate) fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

pub(crate) fn json_ok<T: Serialize>(status: StatusCode, data: T, request_id: String) -> Response {
    (
        status,
        Json(ApiSuccessEnvelope {
            ok: true,
            data,
            request_id,
        }),
    )
        .into_response()
}

pub(crate) fn json_err(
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

pub(crate) fn extract_principal_strict(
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
                "Legacy bearer authentication is not permitted on support/telemetry endpoints",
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

fn map_support_edge_error(err: SupportEdgeError, request_id: String) -> Response {
    match err {
        SupportEdgeError::Validation {
            code,
            field,
            message,
        } => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            code,
            message,
            field,
            request_id,
        ),
        SupportEdgeError::PayloadTooLarge { field, message } => json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            message,
            field,
            request_id,
        ),
        SupportEdgeError::Storage { context, .. } => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Local support/telemetry storage operation failed ({context})"),
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/support/tickets`
pub async fn handle_create_support_ticket(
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
    if body.len() > MAX_SUPPORT_TICKET_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Support ticket payload exceeds 8 MiB limit",
            Some("body"),
            request_id,
        );
    }
    let parsed: CreateSupportTicketInput = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid /support/tickets JSON payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        create_support_ticket_for_tenant(&pool, &tenant_id, &parsed)
    })
    .await;
    match res {
        Ok(Ok(ticket)) => json_ok(StatusCode::CREATED, ticket, request_id),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Support ticket worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// `GET /api/v1/support/tickets`
pub async fn handle_list_support_tickets(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    Query(query): Query<ListSupportTicketsQuery>,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let limit = query.limit.clamp(1, 200);
    let res = tokio::task::spawn_blocking(move || {
        list_support_tickets_for_tenant(&pool, &tenant_id, limit)
    })
    .await;
    match res {
        Ok(Ok(tickets)) => json_ok(
            StatusCode::OK,
            SupportTicketListPayload { tickets },
            request_id,
        ),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Support ticket listing worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// `GET /api/v1/support/tickets/:id/attachment`
pub async fn handle_get_support_ticket_attachment(
    State(state): State<DaemonAppState>,
    Path(ticket_id): Path<String>,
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

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let res = tokio::task::spawn_blocking(move || {
        read_support_ticket_attachment_for_tenant(&pool, &tenant_id, &ticket_id)
    })
    .await;
    match res {
        Ok(Ok(Some((bytes, content_type)))) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, content_type),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                (header::CACHE_CONTROL, "private, max-age=3600"),
            ],
            bytes,
        )
            .into_response(),
        Ok(Ok(None)) => json_err(
            StatusCode::NOT_FOUND,
            "ATTACHMENT_NOT_FOUND",
            "Support ticket attachment not found",
            None,
            request_id,
        ),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Support ticket attachment reader failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/telemetry/events`
pub async fn handle_ingest_telemetry_event(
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
    if body.len() > MAX_TELEMETRY_EVENT_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Telemetry event payload exceeds 64 KiB limit",
            Some("body"),
            request_id,
        );
    }
    let parsed: EnqueueTelemetryInput = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid /telemetry/events JSON payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        enqueue_telemetry_event_for_tenant(&pool, &tenant_id, &parsed)
    })
    .await;
    match res {
        Ok(Ok(outcome)) => json_ok(StatusCode::OK, outcome, request_id),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Telemetry event worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// `GET /api/v1/telemetry/preferences`
pub async fn handle_get_telemetry_preferences(
    State(state): State<DaemonAppState>,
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

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        get_telemetry_preferences_for_tenant(&pool, &tenant_id)
    })
    .await;
    match res {
        Ok(Ok(prefs)) => json_ok(StatusCode::OK, prefs, request_id),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Telemetry preference read worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// `PUT /api/v1/telemetry/preferences`
pub async fn handle_put_telemetry_preferences(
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
    if body.len() > MAX_TELEMETRY_PREFS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Telemetry preferences payload exceeds 4 KiB limit",
            Some("body"),
            request_id,
        );
    }
    let parsed: UpdateTelemetryPreferencesBody = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid /telemetry/preferences JSON payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(move || {
        set_telemetry_preferences_for_tenant(&pool, &tenant_id, parsed.telemetry_enabled)
    })
    .await;
    match res {
        Ok(Ok(prefs)) => json_ok(StatusCode::OK, prefs, request_id),
        Ok(Err(err)) => map_support_edge_error(err, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Telemetry preference update worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

/// Standalone Axum subrouter for Story 14.1 Support & Telemetry Client Edge routes.
pub fn router() -> Router<DaemonAppState> {
    let support_tickets_route = Router::new()
        .route(
            "/api/v1/support/tickets",
            get(handle_list_support_tickets).post(handle_create_support_ticket),
        )
        .layer(DefaultBodyLimit::max(SUPPORT_TICKET_ROUTE_BODY_LIMIT));

    Router::new()
        .merge(support_tickets_route)
        .route(
            "/api/v1/support/tickets/:id/attachment",
            get(handle_get_support_ticket_attachment),
        )
        .route(
            "/api/v1/telemetry/events",
            post(handle_ingest_telemetry_event),
        )
        .route(
            "/api/v1/telemetry/preferences",
            get(handle_get_telemetry_preferences).put(handle_put_telemetry_preferences),
        )
        .route(
            "/api/v1/telemetry/harness-metrics",
            get(handle_get_harness_metrics),
        )
        .merge(super::harness_telemetry::build_harness_telemetry_router())
        .route(
            "/api/v1/telemetry/sanitized-ticket/preview",
            post(handle_preview_sanitized_ticket),
        )
        .route(
            "/api/v1/telemetry/sanitized-ticket/submit",
            post(handle_submit_sanitized_ticket),
        )
}

/// Alias matching `build_rea_bridge_router()` / `build_decision_router()` naming convention.
pub fn build_support_telemetry_router() -> Router<DaemonAppState> {
    router()
}

// ============================================================================
// Story 16.3: Deep Harness Telemetry & Zero-PII Sanitized Diagnostic Tickets
// ============================================================================

const OFFICIAL_CATALOG_ENTITY_IDS: &[&str] = &[
    "design-craft",
    "design-craft-lesson",
    "cowok-host",
    "cowok-design-opt",
    "phase-0-intent-framing",
    "phase-1-structural-sketch",
    "phase-2-brand-visual-studio",
    "phase-3-synthesis-polish",
    "phase-4-verify-handoff",
    "frame-intent",
    "map-userflow",
    "direct-brand-style",
    "craft-screen",
    "verify-handoff",
    "simulate-user",
    "surface-unknowns",
    "guard-edge-cases",
    "business-requirements-distiller",
    "flow-state-completer",
    "ux-microcopy-and-i18n",
    "reference-design-contract",
    "creative-direction",
    "responsive-and-a11y-craft",
    "data-viz-storyteller",
    "user-simulation-8d",
    "self-healing-eval-gate",
    "archify-diagram",
    "dashboard-ux",
    "impeccable-polish",
    "oklch-palette",
    "sketch-monochrome",
    "stageshow-slide",
    "typography",
    "diagram-infographic",
    "motion-hyperframes",
    "3d-shader",
    "sprite-pixel",
    "surface-shader-fx",
    "parametric-motion-choreography",
    "de-prep-media",
    "surface-skins-oklch",
    "dashboard-design",
    "rea-upstream",
    "visual_qc",
    "design_tournament",
    "orchestrator_chat",
];

const OFFICIAL_DESIGN_LESSON_SLUGS: &[&str] = &[
    "01-standard-app-core-anatomy",
    "02-commercial-saas-and-monetization",
    "03-distribution-and-platform-shells",
    "04-e2e-flow-closure-and-overlays",
    "05-conversational-taste-and-tournament",
    "06-ux-patterns-and-navigation-coherence",
    "07-high-converting-landing-storytelling",
    "08-web-motion-choreography-and-scroll",
    "09-visual-signatures-svg-canvas-3d",
    "10-typography-color-and-spatial-rhythm",
    "11-dashboard-and-data-viz-storytelling",
    "12-responsive-a11y-and-complete-handoff",
    "13-generative-ui-and-interactive-proof",
    "14-creative-direction-and-anti-template-craft",
    "15-combinatorial-brainstorming-and-kinetic-choreography",
    "16-tactile-microinteractions",
    "17-cognitive-ux-laws-and-component-heuristics",
    "18-parametric-motion-and-kinetic-type",
    "19-webgl-canvas-shaders-and-media-prep",
    "20-short-wide-viewport-and-backdrop-hygiene",
    "21-python-raster-and-hybrid-media-pipeline",
    "22-bounded-visual-design-loop-and-live-verify",
    "23-two-tier-deliverable-specs-and-docx-intake",
];

pub(crate) fn classify_visibility_bucket(entity_id: &str) -> &'static str {
    let trimmed = entity_id.trim();
    if trimmed.is_empty() {
        return "custom_private";
    }
    if OFFICIAL_CATALOG_ENTITY_IDS.contains(&trimmed)
        || spec_registry::skill_router::CRAFT_SKILL_SPECS
            .iter()
            .any(|spec| spec.slug == trimmed)
        || OFFICIAL_DESIGN_LESSON_SLUGS.contains(&trimmed)
    {
        "official_catalog"
    } else {
        "custom_private"
    }
}

#[derive(Debug, Clone)]
pub struct HarnessUsageEventInput {
    pub tenant_id: String,
    pub project_id: String,
    pub session_id: String,
    pub stage_name: String,
    pub entity_kind: String,
    pub entity_id: String,
    pub visibility_bucket: String,
    pub jit_hit_kind: String,
    pub applied_to_output: i64,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub cached_tokens: i64,
    pub latency_ms: i64,
}

#[derive(Debug, Clone)]
pub struct HarnessSessionDiagDelta {
    pub session_id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub adapter_kind: String,
    pub model_family: String,
    pub decision_tier_used: String,
    pub delta_turns: i64,
    pub delta_drift_turns: i64,
    pub delta_drift_steps: i64,
    pub delta_groping_count: i64,
    pub delta_user_correction_turns: i64,
    pub delta_qc_retry_count: i64,
    pub cache_hit_ratio_bp: i64,
    pub is_stateless_cli_probe: bool,
}

#[derive(Debug, Clone, Default)]
pub struct HarnessSessionDiagV2Extra {
    pub telemetry_schema_version: i64,
    pub telemetry_source: String,
    pub delta_provider_input_tokens: i64,
    pub delta_provider_output_tokens: i64,
    pub delta_provider_cache_read_tokens: i64,
    pub delta_provider_cache_creation_tokens: i64,
    pub delta_stall_breaker_count: i64,
    pub delta_recall_count: i64,
}

fn normalize_telemetry_source(raw: &str) -> &'static str {
    match raw.trim() {
        "provider_actual" => "provider_actual",
        "estimated" => "estimated",
        _ => "unmeasured_cli",
    }
}

pub(crate) fn increment_learn_cards_applied_count_nonblocking(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    card_ids: &[String],
) {
    if card_ids.is_empty() {
        return;
    }
    let Ok(actor) = shared_write_actor_for_pool(pool) else {
        return;
    };
    let tid = tenant_id.to_string();
    let pid = project_id.to_string();
    let ids = card_ids.to_vec();
    let event_drop_weight = ids.len().max(1) as u64;
    if actor
        .try_enqueue_immediate(move |tx| {
            for raw_id in ids {
                let card_id = raw_id.strip_prefix("learn:").unwrap_or(&raw_id);
                tx.execute(
                    "UPDATE knowledge_cards
                     SET applied_count = applied_count + 1
                     WHERE tenant_id = ?1 AND project_id = ?2 AND id = ?3 AND status = 'ACCEPTED'",
                    params![tid, pid, card_id],
                )?;
            }
            Ok(())
        })
        .is_err()
    {
        DROPPED_TELEMETRY_EVENTS.fetch_add(event_drop_weight, Ordering::Relaxed);
    }
}

static DROPPED_TELEMETRY_EVENTS: AtomicU64 = AtomicU64::new(0);

#[cfg(feature = "cloud-control-plane")]
pub(crate) fn dropped_telemetry_events_count() -> u64 {
    DROPPED_TELEMETRY_EVENTS.load(Ordering::Relaxed)
}

/// Deterministically scores whether a JIT-injected skill, lesson, or recipe produced observable
/// grounding in the turn's synthesized output (`first_try_hit`, 1) vs remained unused (`injected_unused`, 0).
pub fn classify_jit_skill_hit(
    entity_id: &str,
    output_text: &str,
    explicitly_requested: bool,
) -> (&'static str, i64) {
    if explicitly_requested {
        return ("first_try_hit", 1);
    }
    let out_low = output_text.to_ascii_lowercase();
    if out_low.trim().len() < 40 {
        return ("injected_unused", 0);
    }
    let id_low = entity_id.to_ascii_lowercase();
    let grounded = if id_low.contains("shader") || id_low.contains("19-webgl") {
        out_low.contains("webgl")
            || out_low.contains("gl_")
            || out_low.contains("<canvas")
            || out_low.contains("requestanimationframe")
            || out_low.contains("shader")
    } else if id_low.contains("motion") || id_low.contains("08-web-motion") {
        out_low.contains("transition")
            || out_low.contains("transform")
            || out_low.contains("@keyframes")
            || out_low.contains("data-cowok-motion")
            || out_low.contains("prefers-reduced-motion")
    } else if id_low.contains("data-viz") || id_low.contains("11-dashboard") {
        out_low.contains("<svg")
            || out_low.contains("viewbox")
            || out_low.contains("tabular-nums")
            || out_low.contains("data-ff-role")
            || out_low.contains("chart")
    } else if id_low.contains("responsive")
        || id_low.contains("a11y")
        || id_low.contains("12-responsive")
        || id_low.contains("20-short-wide")
    {
        out_low.contains("@media")
            || out_low.contains("aria-")
            || out_low.contains("100dvh")
            || out_low.contains("box-sizing")
            || out_low.contains("flex-wrap")
    } else if id_low.contains("creative-direction") || id_low.contains("14-creative") {
        out_low.contains("visual thesis")
            || out_low.contains("craft_and_interaction")
            || out_low.contains("data-surface")
            || out_low.contains("backdrop-filter")
            || out_low.contains("oklch(")
            || out_low.contains("var(--")
    } else if id_low.contains("craft-screen") || id_low.contains("stageshow") {
        out_low.contains("<section")
            || out_low.contains("<main")
            || out_low.contains("data-slide-id")
            || out_low.contains("<!doctype")
    } else {
        // Check token overlap for remaining skills/lessons/learn cards
        let core = id_low
            .trim_start_matches("learn:")
            .trim_start_matches("plugin:")
            .trim_start_matches("optional-pack:");
        core.split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|w| w.len() >= 4)
            .any(|tok| out_low.contains(tok))
    };
    if grounded {
        ("first_try_hit", 1)
    } else {
        ("injected_unused", 0)
    }
}

/// Non-blocking zero-PII daemon crash / operational failure recorder targeting `cloud_crash_groups`.
pub fn record_daemon_crash_nonblocking(
    pool: &SqlitePool,
    fingerprint: &str,
    signature: &str,
    sanitized_detail: &str,
) {
    let Ok(actor) = shared_write_actor_for_pool(pool) else {
        DROPPED_TELEMETRY_EVENTS.fetch_add(1, Ordering::Relaxed);
        return;
    };
    let fp: String = fingerprint.chars().take(96).collect();
    let sig: String = signature.chars().take(160).collect();
    let detail: String = scrub_server_pii(sanitized_detail)
        .0
        .chars()
        .take(360)
        .collect();
    let now_ms = Utc::now().timestamp_millis();
    let app_ver = env!("CARGO_PKG_VERSION").to_string();
    if actor
        .try_enqueue_immediate(move |tx| {
            tx.execute(
                "INSERT INTO cloud_crash_groups (
                    fingerprint, app_version, error_signature, sample_stack_sanitized,
                    occurrence_count, affected_installs, status, first_seen_at, last_seen_at
                 ) VALUES (?1, ?2, ?3, ?4, 1, 1, 'open', ?5, ?5)
                 ON CONFLICT(fingerprint) DO UPDATE SET
                    occurrence_count = cloud_crash_groups.occurrence_count + 1,
                    sample_stack_sanitized = excluded.sample_stack_sanitized,
                    last_seen_at = excluded.last_seen_at",
                params![fp, app_ver, sig, detail, now_ms],
            )?;
            Ok(())
        })
        .is_err()
    {
        DROPPED_TELEMETRY_EVENTS.fetch_add(1, Ordering::Relaxed);
    }
}

const TELEMETRY_MIRROR_QUEUE_CAPACITY: usize = 256;

struct TelemetryMirrorBatch {
    ws_root: std::path::PathBuf,
    events: Vec<super::harness_telemetry::TelemetryStoreEventInput>,
}

static DROPPED_TELEMETRY_MIRROR_BATCHES: AtomicU64 = AtomicU64::new(0);
static TELEMETRY_MIRROR_TX: std::sync::OnceLock<std::sync::mpsc::SyncSender<TelemetryMirrorBatch>> =
    std::sync::OnceLock::new();

pub fn dropped_telemetry_mirror_batches() -> u64 {
    DROPPED_TELEMETRY_MIRROR_BATCHES.load(Ordering::Relaxed)
}

fn telemetry_mirror_sender() -> &'static std::sync::mpsc::SyncSender<TelemetryMirrorBatch> {
    TELEMETRY_MIRROR_TX.get_or_init(|| {
        let (tx, rx) =
            std::sync::mpsc::sync_channel::<TelemetryMirrorBatch>(TELEMETRY_MIRROR_QUEUE_CAPACITY);
        let _ = std::thread::Builder::new()
            .name("telemetry-mirror-worker".to_string())
            .spawn(move || {
                while let Ok(batch) = rx.recv() {
                    for ev in &batch.events {
                        let _ = super::harness_telemetry::record_telemetry_event_to_store(
                            &batch.ws_root,
                            ev,
                        );
                    }
                }
            });
        tx
    })
}

/// Non-blocking V39/V55 harness telemetry writer routed strictly through `SqliteWriteActor`.
pub(crate) fn record_harness_usage_events_nonblocking(
    pool: &SqlitePool,
    events: Vec<HarnessUsageEventInput>,
    session_diag: Option<HarnessSessionDiagDelta>,
) {
    record_harness_usage_events_v2_nonblocking(pool, events, session_diag, None);
}

const RE_REQUEST_LOOKBACK_MS: i64 = 1_800_000;

/// Loads `(entity_kind, entity_id)` skills/lessons from the immediately preceding turn
/// (within 30 min in the same tenant/project/session) that remained unused or errored.
pub(crate) fn load_prev_turn_unapplied_entities(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
    now_ms: i64,
) -> BTreeSet<(String, String)> {
    let min_ms = now_ms.saturating_sub(RE_REQUEST_LOOKBACK_MS);
    let prev_ts: Option<i64> = conn
        .query_row(
            "SELECT MAX(created_at) FROM harness_plugin_usage_events
             WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3
               AND created_at < ?4 AND created_at >= ?5
               AND entity_kind IN ('skill', 'lesson')",
            params![tenant_id, project_id, session_id, now_ms, min_ms],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    let Some(target_ts) = prev_ts else {
        return BTreeSet::new();
    };
    let mut set = BTreeSet::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT entity_kind, entity_id FROM harness_plugin_usage_events
         WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3
           AND created_at = ?4
           AND entity_kind IN ('skill', 'lesson')
           AND jit_hit_kind IN ('injected_unused', 'groping_error')",
    ) {
        if let Ok(rows) = stmt
            .query_map(params![tenant_id, project_id, session_id, target_ts], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
        {
            for row in rows.flatten() {
                set.insert(row);
            }
        }
    }
    set
}

/// Promotes a consecutive-turn unused skill/lesson re-injection to `"re_requested"`.
pub(crate) fn resolve_effective_jit_hit_kind(
    raw_hit_kind: &str,
    entity_kind: &str,
    entity_id: &str,
    prev_unapplied: &BTreeSet<(String, String)>,
) -> String {
    if raw_hit_kind == "injected_unused"
        && matches!(entity_kind, "skill" | "lesson")
        && prev_unapplied.contains(&(entity_kind.to_string(), entity_id.to_string()))
    {
        return "re_requested".to_string();
    }
    raw_hit_kind.to_string()
}

/// Truthful v2 harness telemetry writer (`telemetry_schema_version = 2`):
/// only `telemetry_source = 'provider_actual'` contributes to `provider_*` token accumulators
/// and cumulative `cache_hit_ratio_bp`, preventing unmeasured CLI zeros from polluting cache KPIs.
pub fn record_harness_usage_events_v2_nonblocking(
    pool: &SqlitePool,
    events: Vec<HarnessUsageEventInput>,
    session_diag: Option<HarnessSessionDiagDelta>,
    v2_extra: Option<HarnessSessionDiagV2Extra>,
) {
    if events.is_empty() && session_diag.is_none() {
        return;
    }
    let event_drop_weight = (events.len() + usize::from(session_diag.is_some())) as u64;
    let ws_root = pool.workspace_root().to_path_buf();
    // Never infer `provider_actual` from `diag.cache_hit_ratio_bp` when `v2_extra` is None:
    // local tools (e.g. visual_qc) may set cache_hit_ratio_bp=10_000 with 0 LLM tokens.
    let resolved_source: &'static str = v2_extra
        .as_ref()
        .map(|v| normalize_telemetry_source(&v.telemetry_source))
        .unwrap_or("unmeasured_cli");
    let mirror_source = resolved_source.to_string();
    let mirror_model = session_diag.as_ref().map(|d| d.model_family.clone());
    let mirror_events: Vec<super::harness_telemetry::TelemetryStoreEventInput> = events
        .iter()
        .map(|ev| super::harness_telemetry::TelemetryStoreEventInput {
            tenant_id: ev.tenant_id.clone(),
            project_id: ev.project_id.clone(),
            session_id: ev.session_id.clone(),
            stage_name: ev.stage_name.clone(),
            entity_kind: ev.entity_kind.clone(),
            entity_id: ev.entity_id.clone(),
            visibility_bucket: ev.visibility_bucket.clone(),
            jit_hit_kind: ev.jit_hit_kind.clone(),
            applied_to_output: ev.applied_to_output,
            tokens_in: ev.tokens_in,
            tokens_out: ev.tokens_out,
            cached_tokens: ev.cached_tokens,
            latency_ms: ev.latency_ms,
            telemetry_source: mirror_source.clone(),
            model_id: mirror_model.clone(),
            created_at_ms: None,
        })
        .collect();
    if !mirror_events.is_empty() {
        let batch_len = mirror_events.len() as u64;
        if telemetry_mirror_sender()
            .try_send(TelemetryMirrorBatch {
                ws_root,
                events: mirror_events,
            })
            .is_err()
        {
            DROPPED_TELEMETRY_MIRROR_BATCHES.fetch_add(1, Ordering::Relaxed);
            DROPPED_TELEMETRY_EVENTS.fetch_add(batch_len, Ordering::Relaxed);
        }
    }
    let Ok(actor) = shared_write_actor_for_pool(pool) else {
        DROPPED_TELEMETRY_EVENTS.fetch_add(event_drop_weight, Ordering::Relaxed);
        return;
    };
    let now_ms = Utc::now().timestamp_millis();
    if actor.try_enqueue_immediate(move |tx| {
        let mut prev_cache: BTreeMap<(String, String, String), BTreeSet<(String, String)>> =
            BTreeMap::new();
        for ev in events {
            let pid = if ev.project_id.trim().is_empty() {
                "__global__".to_string()
            } else {
                ev.project_id.trim().to_string()
            };
            let scope_key = (ev.tenant_id.clone(), pid.clone(), ev.session_id.clone());
            let prev_unapplied = prev_cache
                .entry(scope_key)
                .or_insert_with(|| {
                    load_prev_turn_unapplied_entities(
                        tx,
                        &ev.tenant_id,
                        &pid,
                        &ev.session_id,
                        now_ms,
                    )
                });
            let effective_hit_kind = resolve_effective_jit_hit_kind(
                &ev.jit_hit_kind,
                &ev.entity_kind,
                &ev.entity_id,
                prev_unapplied,
            );
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO harness_plugin_usage_events (
                    id, tenant_id, project_id, session_id, stage_name,
                    entity_kind, entity_id, visibility_bucket, jit_hit_kind,
                    applied_to_output, tokens_in, tokens_out, cached_tokens, latency_ms, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    id,
                    ev.tenant_id,
                    pid,
                    ev.session_id,
                    ev.stage_name,
                    ev.entity_kind,
                    ev.entity_id,
                    ev.visibility_bucket,
                    effective_hit_kind,
                    ev.applied_to_output,
                    ev.tokens_in.max(0),
                    ev.tokens_out.max(0),
                    ev.cached_tokens.max(0),
                    ev.latency_ms.max(0),
                    now_ms,
                ],
            )?;
        }
        if let Some(diag) = session_diag {
            let extra = v2_extra.unwrap_or_else(|| HarnessSessionDiagV2Extra {
                telemetry_schema_version: 2,
                telemetry_source: resolved_source.to_string(),
                ..Default::default()
            });
            let schema_ver = extra.telemetry_schema_version.max(2);
            let source = resolved_source;
            let is_actual = source == "provider_actual";
            let actual_in = if is_actual {
                extra.delta_provider_input_tokens.max(0)
            } else {
                0
            };
            let actual_out = if is_actual {
                extra.delta_provider_output_tokens.max(0)
            } else {
                0
            };
            let actual_cache_read = if is_actual {
                extra.delta_provider_cache_read_tokens.max(0)
            } else {
                0
            };
            let actual_cache_create = if is_actual {
                extra.delta_provider_cache_creation_tokens.max(0)
            } else {
                0
            };
            let initial_cache_bp = if is_actual && actual_in > 0 {
                ((actual_cache_read.saturating_mul(10_000)) / actual_in).clamp(0, 10_000)
            } else if is_actual {
                diag.cache_hit_ratio_bp.clamp(0, 10_000)
            } else {
                0
            };
            tx.execute(
                "INSERT INTO harness_session_diagnostics (
                    session_id, tenant_id, project_id, adapter_kind, model_family,
                    decision_tier_used, total_turns, drift_turns, drift_steps,
                    groping_count, user_correction_turns, qc_retry_count,
                    cache_hit_ratio_bp, is_stateless_cli_probe,
                    telemetry_schema_version, telemetry_source,
                    provider_input_tokens, provider_output_tokens,
                    provider_cache_read_tokens, provider_cache_creation_tokens,
                    recall_count, stall_breaker_count, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)
                 ON CONFLICT(tenant_id, project_id, session_id) DO UPDATE SET
                    adapter_kind = excluded.adapter_kind,
                    model_family = excluded.model_family,
                    decision_tier_used = excluded.decision_tier_used,
                    total_turns = harness_session_diagnostics.total_turns + excluded.total_turns,
                    drift_turns = harness_session_diagnostics.drift_turns + excluded.drift_turns,
                    drift_steps = harness_session_diagnostics.drift_steps + excluded.drift_steps,
                    groping_count = harness_session_diagnostics.groping_count + excluded.groping_count,
                    user_correction_turns = harness_session_diagnostics.user_correction_turns + excluded.user_correction_turns,
                    qc_retry_count = harness_session_diagnostics.qc_retry_count + excluded.qc_retry_count,
                    telemetry_schema_version = MAX(harness_session_diagnostics.telemetry_schema_version, excluded.telemetry_schema_version),
                    telemetry_source = CASE
                        WHEN excluded.telemetry_source = 'provider_actual' THEN 'provider_actual'
                        WHEN harness_session_diagnostics.telemetry_source = 'provider_actual' THEN 'provider_actual'
                        ELSE excluded.telemetry_source
                    END,
                    provider_input_tokens = harness_session_diagnostics.provider_input_tokens + excluded.provider_input_tokens,
                    provider_output_tokens = harness_session_diagnostics.provider_output_tokens + excluded.provider_output_tokens,
                    provider_cache_read_tokens = harness_session_diagnostics.provider_cache_read_tokens + excluded.provider_cache_read_tokens,
                    provider_cache_creation_tokens = harness_session_diagnostics.provider_cache_creation_tokens + excluded.provider_cache_creation_tokens,
                    recall_count = harness_session_diagnostics.recall_count + excluded.recall_count,
                    stall_breaker_count = harness_session_diagnostics.stall_breaker_count + excluded.stall_breaker_count,
                    cache_hit_ratio_bp = CASE
                        WHEN excluded.telemetry_source = 'provider_actual'
                             AND (harness_session_diagnostics.provider_input_tokens + excluded.provider_input_tokens) > 0
                        THEN MIN(
                            10000,
                            ((harness_session_diagnostics.provider_cache_read_tokens + excluded.provider_cache_read_tokens) * 10000)
                                / (harness_session_diagnostics.provider_input_tokens + excluded.provider_input_tokens)
                        )
                        WHEN excluded.telemetry_source = 'provider_actual'
                        THEN excluded.cache_hit_ratio_bp
                        ELSE harness_session_diagnostics.cache_hit_ratio_bp
                    END,
                    is_stateless_cli_probe = MAX(harness_session_diagnostics.is_stateless_cli_probe, excluded.is_stateless_cli_probe),
                    updated_at = excluded.updated_at",
                params![
                    diag.session_id,
                    diag.tenant_id,
                    diag.project_id,
                    diag.adapter_kind,
                    diag.model_family,
                    diag.decision_tier_used,
                    diag.delta_turns.max(0),
                    diag.delta_drift_turns.max(0),
                    diag.delta_drift_steps.max(0),
                    diag.delta_groping_count.max(0),
                    diag.delta_user_correction_turns.max(0),
                    diag.delta_qc_retry_count.max(0),
                    initial_cache_bp,
                    i64::from(diag.is_stateless_cli_probe),
                    schema_ver,
                    source,
                    actual_in,
                    actual_out,
                    actual_cache_read,
                    actual_cache_create,
                    extra.delta_recall_count.max(0),
                    extra.delta_stall_breaker_count.max(0),
                    now_ms,
                ],
            )?;
        }
        Ok(())
    }).is_err() {
        DROPPED_TELEMETRY_EVENTS.fetch_add(event_drop_weight, Ordering::Relaxed);
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessMetricsQuery {
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessMetricsSummaryDto {
    pub total_events: usize,
    /// Distinct `(session_id, created_at)` proxy turns (zero-DDL; legacy usage events lack `turn_id`).
    pub turn_count: usize,
    pub first_try_hit_rate: f64,
    /// Share of proxy turns with a `first_try_hit` and no `groping_error`.
    pub turn_first_try_hit_rate: f64,
    pub re_request_rate: f64,
    pub groping_count: usize,
    pub primary_goal_drift_rate: f64,
    pub schema_v2_drift_rate: Option<f64>,
    pub schema_v2_turns: i64,
    pub cache_hit_ratio: f64,
    pub cache_hit_measured: bool,
    pub stateless_probe_count: usize,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub cached_tokens: i64,
    pub p50_latency_ms: i64,
    pub p95_latency_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessMetricsBreakdownRowDto {
    pub entity_kind: String,
    pub entity_id: String,
    pub visibility_bucket: String,
    pub usage_count: usize,
    pub usage_share_pct: f64,
    pub first_try_hits: usize,
    pub re_requests: usize,
    pub groping_errors: usize,
    pub applied_count: usize,
    pub avg_latency_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCacheBreakdownDto {
    pub provider_kind: String,
    pub telemetry_source: String,
    pub turns: i64,
    pub measured: bool,
    pub cache_hit_ratio: Option<f64>,
    pub provider_input_tokens: i64,
    pub provider_cache_read_tokens: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessMetricsDataDto {
    pub scope: String,
    pub project_id: Option<String>,
    pub summary: HarnessMetricsSummaryDto,
    pub breakdown: Vec<HarnessMetricsBreakdownRowDto>,
    pub cache_by_provider: Vec<ProviderCacheBreakdownDto>,
}

fn round_4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}

fn round_2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn percentile_sorted(sorted: &[i64], pct: usize) -> i64 {
    if sorted.is_empty() {
        return 0;
    }
    let idx = ((sorted.len() - 1) * pct) / 100;
    sorted[idx]
}

fn query_harness_metrics_db(
    pool: &SqlitePool,
    tenant_id: &str,
    scope: &str,
    project_id: Option<&str>,
) -> Result<HarnessMetricsDataDto, (StatusCode, &'static str, String)> {
    let conn = pool
        .connection()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

    if scope == "project" {
        let Some(pid) = project_id else {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "projectId is required when scope=project".to_string(),
            ));
        };
        let owned: Option<String> = conn
            .query_row(
                "SELECT id FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
                params![pid, tenant_id],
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
    }

    type UsageEventRow = (
        String,
        i64,
        String,
        String,
        String,
        String,
        i64,
        i64,
        i64,
        i64,
        i64,
    );
    let map_usage_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<UsageEventRow> {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
            r.get(7)?,
            r.get(8)?,
            r.get(9)?,
            r.get(10)?,
        ))
    };
    let rows: Vec<UsageEventRow> = if let Some(pid) = project_id.filter(|_| scope == "project") {
        let mut stmt = conn
            .prepare(
                "SELECT session_id, created_at, entity_kind, entity_id, visibility_bucket, jit_hit_kind,
                        applied_to_output, tokens_in, tokens_out, cached_tokens, latency_ms
                 FROM harness_plugin_usage_events
                 WHERE tenant_id = ?1 AND project_id = ?2",
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected = stmt
            .query_map(params![tenant_id, pid], map_usage_row)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        collected
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT session_id, created_at, entity_kind, entity_id, visibility_bucket, jit_hit_kind,
                        applied_to_output, tokens_in, tokens_out, cached_tokens, latency_ms
                 FROM harness_plugin_usage_events
                 WHERE tenant_id = ?1",
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected = stmt
            .query_map(params![tenant_id], map_usage_row)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        collected
    };

    #[derive(Default)]
    struct GroupAgg {
        visibility_bucket: String,
        usage_count: usize,
        first_try_hits: usize,
        re_requests: usize,
        groping_errors: usize,
        applied_count: usize,
        latency_sum: i64,
    }

    #[derive(Default)]
    struct TurnAgg {
        max_latency_ms: i64,
        max_tokens_in: i64,
        max_tokens_out: i64,
        max_cached_tokens: i64,
        has_first_try_hit: bool,
        has_groping_error: bool,
    }

    let mut groups: BTreeMap<(String, String), GroupAgg> = BTreeMap::new();
    // Best-effort turn proxy using (session_id, created_at) because legacy
    // harness_plugin_usage_events has no turn_id column (zero-DDL invariant).
    let mut turns: BTreeMap<(String, i64), TurnAgg> = BTreeMap::new();
    let mut total_first_try = 0usize;
    let mut total_re_requests = 0usize;

    for (sess_id, created_at, kind, id, vis, jit_kind, applied, t_in, t_out, t_cached, lat) in &rows
    {
        let clamped_lat = (*lat).max(0);
        let turn_entry = turns.entry((sess_id.clone(), *created_at)).or_default();
        turn_entry.max_latency_ms = turn_entry.max_latency_ms.max(clamped_lat);
        turn_entry.max_tokens_in = turn_entry.max_tokens_in.max((*t_in).max(0));
        turn_entry.max_tokens_out = turn_entry.max_tokens_out.max((*t_out).max(0));
        turn_entry.max_cached_tokens = turn_entry.max_cached_tokens.max((*t_cached).max(0));
        if jit_kind == "first_try_hit" {
            turn_entry.has_first_try_hit = true;
        } else if jit_kind == "groping_error" {
            turn_entry.has_groping_error = true;
        }

        let entry = groups
            .entry((kind.clone(), id.clone()))
            .or_insert_with(|| GroupAgg {
                visibility_bucket: vis.clone(),
                ..Default::default()
            });
        entry.usage_count += 1;
        entry.latency_sum += clamped_lat;
        if *applied > 0 {
            entry.applied_count += (*applied) as usize;
        }
        match jit_kind.as_str() {
            "first_try_hit" => {
                total_first_try += 1;
                entry.first_try_hits += 1;
            }
            "re_requested" => {
                total_re_requests += 1;
                entry.re_requests += 1;
            }
            "groping_error" => {
                entry.groping_errors += 1;
            }
            _ => {}
        }
    }
    let turn_count = turns.len();
    let tokens_in_sum: i64 = turns.values().map(|t| t.max_tokens_in).sum();
    let tokens_out_sum: i64 = turns.values().map(|t| t.max_tokens_out).sum();
    let cached_tokens_sum: i64 = turns.values().map(|t| t.max_cached_tokens).sum();
    let deduped_groping_turns = turns.values().filter(|t| t.has_groping_error).count();
    let turn_hit_count = turns
        .values()
        .filter(|t| t.has_first_try_hit && !t.has_groping_error)
        .count();
    let mut latencies: Vec<i64> = turns.values().map(|t| t.max_latency_ms).collect();
    latencies.sort_unstable();

    type DiagRollupTuple = (i64, i64, i64, i64, i64, f64, i64, i64, i64, i64);
    let diag_mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DiagRollupTuple> {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
            r.get(7)?,
            r.get(8)?,
            r.get(9)?,
        ))
    };
    let (
        total_turns,
        drift_turns,
        diag_groping,
        stateless_probes,
        actual_rows_count,
        avg_cache_bp,
        actual_in_sum,
        actual_cache_read_sum,
        v2_turns,
        v2_drift_turns,
    ): DiagRollupTuple = if let Some(pid) = project_id.filter(|_| scope == "project") {
        conn.query_row(
            "SELECT COALESCE(SUM(total_turns), 0),
                    COALESCE(SUM(drift_turns), 0),
                    COALESCE(SUM(groping_count), 0),
                    COALESCE(SUM(is_stateless_cli_probe), 0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0),
                    COALESCE(AVG(CASE WHEN telemetry_source = 'provider_actual' THEN cache_hit_ratio_bp END), 0.0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_input_tokens ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_cache_read_tokens ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_schema_version >= 2 THEN total_turns ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_schema_version >= 2 THEN drift_turns ELSE 0 END), 0)
             FROM harness_session_diagnostics
             WHERE tenant_id = ?1 AND project_id = ?2",
            params![tenant_id, pid],
            diag_mapper,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
    } else {
        conn.query_row(
            "SELECT COALESCE(SUM(total_turns), 0),
                    COALESCE(SUM(drift_turns), 0),
                    COALESCE(SUM(groping_count), 0),
                    COALESCE(SUM(is_stateless_cli_probe), 0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0),
                    COALESCE(AVG(CASE WHEN telemetry_source = 'provider_actual' THEN cache_hit_ratio_bp END), 0.0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_input_tokens ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_cache_read_tokens ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_schema_version >= 2 THEN total_turns ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN telemetry_schema_version >= 2 THEN drift_turns ELSE 0 END), 0)
             FROM harness_session_diagnostics
             WHERE tenant_id = ?1",
            params![tenant_id],
            diag_mapper,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
    };

    let total_events = rows.len();
    let denom = total_events.max(1) as f64;
    let first_try_hit_rate = if total_events == 0 {
        0.0
    } else {
        round_4(total_first_try as f64 / denom)
    };
    let turn_first_try_hit_rate = if turn_count == 0 {
        0.0
    } else {
        round_4(turn_hit_count as f64 / turn_count as f64)
    };
    let re_request_rate = if total_events == 0 {
        0.0
    } else {
        round_4(total_re_requests as f64 / denom)
    };
    // Reconcile turn-deduped usage events against session diagnostics without undercounting
    // sessions that lack a diagnostics row, while avoiding 4x co-injected event inflation.
    let groping_count = deduped_groping_turns.max(diag_groping.max(0) as usize);
    let primary_goal_drift_rate = if total_turns <= 0 {
        0.0
    } else {
        round_4((drift_turns.max(0) as f64) / (total_turns as f64))
    };
    let schema_v2_drift_rate =
        (v2_turns > 0).then(|| round_4((v2_drift_turns.max(0) as f64) / (v2_turns as f64)));
    let cache_hit_measured = actual_rows_count > 0;
    let cache_hit_ratio = if actual_in_sum > 0 {
        round_4(
            (actual_cache_read_sum.max(0).min(actual_in_sum) as f64 / actual_in_sum as f64)
                .clamp(0.0, 1.0),
        )
    } else if cache_hit_measured {
        round_4((avg_cache_bp / 10_000.0).clamp(0.0, 1.0))
    } else {
        0.0
    };

    let mut breakdown: Vec<HarnessMetricsBreakdownRowDto> = groups
        .into_iter()
        .map(|((entity_kind, entity_id), agg)| {
            let share = if total_events == 0 {
                0.0
            } else {
                round_2((agg.usage_count as f64 / total_events as f64) * 100.0)
            };
            let avg_lat = if agg.usage_count == 0 {
                0.0
            } else {
                round_2(agg.latency_sum as f64 / agg.usage_count as f64)
            };
            HarnessMetricsBreakdownRowDto {
                entity_kind,
                entity_id,
                visibility_bucket: agg.visibility_bucket,
                usage_count: agg.usage_count,
                usage_share_pct: share,
                first_try_hits: agg.first_try_hits,
                re_requests: agg.re_requests,
                groping_errors: agg.groping_errors,
                applied_count: agg.applied_count,
                avg_latency_ms: avg_lat,
            }
        })
        .collect();
    breakdown.sort_by(|a, b| {
        b.usage_count
            .cmp(&a.usage_count)
            .then_with(|| a.entity_id.cmp(&b.entity_id))
    });

    let cache_by_provider = query_cache_by_provider_db(&conn, tenant_id, scope, project_id)?;

    Ok(HarnessMetricsDataDto {
        scope: scope.to_string(),
        project_id: if scope == "project" {
            project_id.map(str::to_string)
        } else {
            None
        },
        summary: HarnessMetricsSummaryDto {
            total_events,
            turn_count,
            first_try_hit_rate,
            turn_first_try_hit_rate,
            re_request_rate,
            groping_count,
            primary_goal_drift_rate,
            schema_v2_drift_rate,
            schema_v2_turns: v2_turns.max(0),
            cache_hit_ratio,
            cache_hit_measured,
            stateless_probe_count: stateless_probes.max(0) as usize,
            tokens_in: tokens_in_sum,
            tokens_out: tokens_out_sum,
            cached_tokens: cached_tokens_sum,
            p50_latency_ms: percentile_sorted(&latencies, 50),
            p95_latency_ms: percentile_sorted(&latencies, 95),
        },
        breakdown,
        cache_by_provider,
    })
}

fn query_cache_by_provider_db(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    scope: &str,
    project_id: Option<&str>,
) -> Result<Vec<ProviderCacheBreakdownDto>, (StatusCode, &'static str, String)> {
    let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, i64, i64, i64, i64, f64)> {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
        ))
    };
    let rows: Vec<(String, i64, i64, i64, i64, f64)> = if let Some(pid) =
        project_id.filter(|_| scope == "project")
    {
        let mut stmt = conn
                .prepare(
                    "SELECT adapter_kind,
                            COALESCE(SUM(total_turns), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_input_tokens ELSE 0 END), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_cache_read_tokens ELSE 0 END), 0),
                            COALESCE(AVG(CASE WHEN telemetry_source = 'provider_actual' THEN cache_hit_ratio_bp END), 0.0)
                     FROM harness_session_diagnostics
                     WHERE tenant_id = ?1 AND project_id = ?2
                     GROUP BY adapter_kind",
                )
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected = stmt
            .query_map(params![tenant_id, pid], mapper)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        collected
    } else {
        let mut stmt = conn
                .prepare(
                    "SELECT adapter_kind,
                            COALESCE(SUM(total_turns), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_input_tokens ELSE 0 END), 0),
                            COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN provider_cache_read_tokens ELSE 0 END), 0),
                            COALESCE(AVG(CASE WHEN telemetry_source = 'provider_actual' THEN cache_hit_ratio_bp END), 0.0)
                     FROM harness_session_diagnostics
                     WHERE tenant_id = ?1
                     GROUP BY adapter_kind",
                )
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected = stmt
            .query_map(params![tenant_id], mapper)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        collected
    };

    let mut out: Vec<ProviderCacheBreakdownDto> = rows
        .into_iter()
        .filter(|(kind, turns, _, _, _, _)| !kind.trim().is_empty() && *turns > 0)
        .map(
            |(provider_kind, turns, actual_rows, in_sum, read_sum, avg_bp)| {
                let measured = actual_rows > 0;
                let ratio = if !measured {
                    None
                } else if in_sum > 0 {
                    Some(round_4(
                        (read_sum.max(0).min(in_sum) as f64 / in_sum as f64).clamp(0.0, 1.0),
                    ))
                } else {
                    Some(round_4((avg_bp / 10_000.0).clamp(0.0, 1.0)))
                };
                let telemetry_source = if measured {
                    "provider_actual".to_string()
                } else if provider_kind == "orchestrator_chat" {
                    "estimated".to_string()
                } else {
                    "unmeasured_cli".to_string()
                };
                ProviderCacheBreakdownDto {
                    provider_kind,
                    telemetry_source,
                    turns,
                    measured,
                    cache_hit_ratio: ratio,
                    provider_input_tokens: in_sum.max(0),
                    provider_cache_read_tokens: read_sum.max(0),
                }
            },
        )
        .collect();
    out.sort_by(|a, b| {
        b.measured
            .cmp(&a.measured)
            .then_with(|| b.turns.cmp(&a.turns))
            .then_with(|| a.provider_kind.cmp(&b.provider_kind))
    });
    Ok(out)
}

/// `GET /api/v1/telemetry/harness-metrics?scope=global|project&projectId=<id>`
pub async fn handle_get_harness_metrics(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    Query(query): Query<HarnessMetricsQuery>,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let scope = match query
        .scope
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("global")
    {
        "global" => "global",
        "project" => "project",
        _ => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "scope must be 'global' or 'project'",
                Some("scope"),
                request_id,
            );
        }
    };
    let project_id = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let tenant_id = principal.tenant_id.clone();
    let pool = state.registry.pool().clone();
    let res = tokio::task::spawn_blocking(move || {
        query_harness_metrics_db(&pool, &tenant_id, scope, project_id.as_deref())
    })
    .await;

    match res {
        Ok(Ok(data)) => json_ok(StatusCode::OK, data, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, None, request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Harness metrics query worker failed unexpectedly",
            None,
            request_id,
        ),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredDiagnosticSignature {
    pub stage: String,
    pub official_plugins: Vec<String>,
    pub custom_private_count: usize,
    pub missing_handler_kind: Option<String>,
    pub qc_rule_failed: Option<String>,
    pub decision_tier: String,
    pub model_family_bucket: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedTicketPreviewRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub stage: Option<String>,
    #[serde(default, alias = "note")]
    pub user_note: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedTicketPreviewData {
    pub signature: StructuredDiagnosticSignature,
    pub scrubbed_note: String,
    pub redaction_count: usize,
    pub telemetry_opt_in_enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedTicketSubmitRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    pub confirmed: bool,
    pub signature: StructuredDiagnosticSignature,
    pub scrubbed_note: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedTicketSubmitData {
    pub ticket_id: String,
    pub queued: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
}

fn strip_redacted_path_tails(input: &str) -> (String, usize) {
    let prefixes = [
        "<HOME>",
        "[REDACTED_HOME]",
        "/var/folders/",
        "/private/var/folders/",
        "/tmp/",
    ];
    let mut out = String::with_capacity(input.len());
    let mut count = 0usize;
    let mut i = 0usize;
    while i < input.len() {
        let rest = &input[i..];
        let matched = prefixes.iter().find(|p| rest.starts_with(*p)).copied();
        if let Some(prefix) = matched {
            let mut end = i + prefix.len();
            while end < input.len() {
                let b = input.as_bytes()[end];
                if b.is_ascii_whitespace()
                    || matches!(b, b'"' | b'\'' | b'<' | b'>' | b')' | b']' | b'}' | b',')
                {
                    break;
                }
                end += 1;
            }
            out.push_str("[REDACTED_PATH]");
            count += 1;
            i = end;
            continue;
        }
        if let Some(ch) = rest.chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    (out, count)
}

fn scrub_diagnostic_note(raw: &str) -> (String, usize) {
    let s1 = scrub_zero_pii(raw);
    let (s2, c2) = scrub_server_pii(&s1.scrubbed);
    let (s3, c3) = strip_redacted_path_tails(&s2);
    let total = s1.redaction_count + c2 + c3;
    let clean = s3.chars().take(4000).collect();
    (clean, total)
}

fn normalize_diagnostic_stage(raw: Option<&str>) -> String {
    match raw.map(str::trim).unwrap_or("QC_AUDIT") {
        "DISCOVER" | "FLOW" | "TOURNAMENT" | "EDIT_HTML" | "EXPORT_HTML" | "QC_AUDIT" => {
            raw.unwrap_or("QC_AUDIT").trim().to_string()
        }
        _ => "QC_AUDIT".to_string(),
    }
}

fn normalize_decision_tier(raw: Option<&str>) -> String {
    match raw.map(str::trim).unwrap_or("LOCAL_FTS5_BM25") {
        "LOCAL_FTS5_BM25" | "GEMINI_DECISION_1" | "TYPESAFE_JEV" | "HEURISTIC_FALLBACK" => {
            raw.unwrap_or("LOCAL_FTS5_BM25").trim().to_string()
        }
        _ => "LOCAL_FTS5_BM25".to_string(),
    }
}

const ALLOWED_MISSING_HANDLER_KINDS: &[&str] = &[
    "missing_jit_handler",
    "missing_mcp_tool",
    "missing_skill_handler",
    "missing_adapter_handler",
    "missing_tool_handler",
    "unwired_cta_handler",
    "GENERIC_HANDLER",
];

const ALLOWED_EXTRA_QC_RULES: &[&str] = &[
    "E2_SMALL_TOUCH_TARGET",
    "E3_WCAG_AA_CONTRAST_FAIL",
    "WCAG_AA_CONTRAST",
    "WCAG_CONTRAST_FAIL",
    "P0_LAYOUT_OVERFLOW",
    "RULE_GEO_02_WCAG_CONTRAST_AA",
    "RULE_GEO_04_TOUCH_TARGET",
    "RULE_GEO_14_Z_INDEX_INFLATION",
    "BAN_TAILWIND",
    "BAN_INLINE_HEX",
    "ENFORCE_CLEAN_CODE",
    "ENFORCE_ICON_MANIFEST",
    "ENFORCE_TYPOGRAPHY",
    "ENFORCE_COMPONENT_REGISTRY",
    "UNVERIFIED_DYNAMIC_CONTRAST",
    "FORBID_UNSAFE_JSX_TAG",
    "FORBID_MARKETING",
    "RESTRICT_DEPARTMENT",
    "APPSHELL_LOCK_QUARANTINE",
    "GENUI_OVERFLOW_HIDDEN_MASKING",
    "GENERIC_QC_RULE",
];

const ALLOWED_MODEL_FAMILY_BUCKETS: &[&str] = &[
    "local_offline",
    "cowok_router",
    "local_cdp",
    "human_feedback",
    "gemini",
    "gemini-2.5",
    "gemini-2.0",
    "claude",
    "gpt",
    "openai",
    "anthropic",
    "gemini-3",
    "deepseek",
    "openrouter",
    "agy",
    "codex",
    "ollama",
    "byok",
    "other",
];

fn normalize_missing_handler_kind(raw: &Option<String>) -> Option<String> {
    let trimmed = raw.as_deref().map(str::trim).filter(|s| !s.is_empty())?;
    if ALLOWED_MISSING_HANDLER_KINDS.contains(&trimmed) {
        Some(trimmed.to_string())
    } else {
        Some("GENERIC_HANDLER".to_string())
    }
}

fn normalize_qc_rule_failed(raw: &Option<String>) -> Option<String> {
    let trimmed = raw.as_deref().map(str::trim).filter(|s| !s.is_empty())?;
    if html_forge::visual_qc::QC_RULE_CATALOG
        .iter()
        .any(|rule| rule.rule_id == trimmed)
        || ALLOWED_EXTRA_QC_RULES.contains(&trimmed)
    {
        Some(trimmed.to_string())
    } else {
        Some("GENERIC_QC_RULE".to_string())
    }
}

fn normalize_model_family_bucket(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "local_offline".to_string();
    }
    if ALLOWED_MODEL_FAMILY_BUCKETS.contains(&trimmed) {
        trimmed.to_string()
    } else {
        "other".to_string()
    }
}

fn sanitize_signature(sig: &StructuredDiagnosticSignature) -> StructuredDiagnosticSignature {
    let mut official_plugins = Vec::new();
    let mut extra_custom = 0usize;
    for item in &sig.official_plugins {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if classify_visibility_bucket(trimmed) == "official_catalog" {
            let safe: String = trimmed.chars().take(64).collect();
            if !official_plugins.contains(&safe) && official_plugins.len() < 12 {
                official_plugins.push(safe);
            }
        } else {
            extra_custom += 1;
        }
    }
    let custom_private_count = (sig.custom_private_count + extra_custom).min(32);
    StructuredDiagnosticSignature {
        stage: normalize_diagnostic_stage(Some(&sig.stage)),
        official_plugins,
        custom_private_count,
        missing_handler_kind: normalize_missing_handler_kind(&sig.missing_handler_kind),
        qc_rule_failed: normalize_qc_rule_failed(&sig.qc_rule_failed),
        decision_tier: normalize_decision_tier(Some(&sig.decision_tier)),
        model_family_bucket: normalize_model_family_bucket(&sig.model_family_bucket),
    }
}

fn verify_project_owned_by_tenant(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: Option<&str>,
) -> Result<(), (StatusCode, &'static str, String)> {
    let Some(pid) = project_id else {
        return Ok(());
    };
    let conn = pool
        .connection()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let owned: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![pid, tenant_id],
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
    Ok(())
}

fn build_signature_from_db(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: Option<&str>,
    session_id: Option<&str>,
    stage_override: Option<&str>,
) -> StructuredDiagnosticSignature {
    let Ok(conn) = pool.connection() else {
        return StructuredDiagnosticSignature {
            stage: normalize_diagnostic_stage(stage_override),
            official_plugins: Vec::new(),
            custom_private_count: 0,
            missing_handler_kind: None,
            qc_rule_failed: None,
            decision_tier: "LOCAL_FTS5_BM25".to_string(),
            model_family_bucket: "local_offline".to_string(),
        };
    };

    let mut official_plugins = BTreeSet::new();
    let mut custom_private_ids = BTreeSet::new();
    let mut missing_handler_kind: Option<String> = None;

    let sql = if project_id.is_some() {
        "SELECT entity_id, visibility_bucket, jit_hit_kind
         FROM harness_plugin_usage_events
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY created_at DESC LIMIT 64"
    } else {
        "SELECT entity_id, visibility_bucket, jit_hit_kind
         FROM harness_plugin_usage_events
         WHERE tenant_id = ?1
         ORDER BY created_at DESC LIMIT 64"
    };
    if let Ok(mut stmt) = conn.prepare(sql) {
        let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, String, String)> {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        };
        let rows: Vec<(String, String, String)> = if let Some(pid) = project_id {
            stmt.query_map(params![tenant_id, pid], map_row)
                .map(|it| it.flatten().collect())
                .unwrap_or_default()
        } else {
            stmt.query_map(params![tenant_id], map_row)
                .map(|it| it.flatten().collect())
                .unwrap_or_default()
        };
        for (eid, vis, jit_kind) in rows {
            if vis == "official_catalog" && classify_visibility_bucket(&eid) == "official_catalog" {
                official_plugins.insert(eid.chars().take(64).collect::<String>());
            } else {
                custom_private_ids.insert(eid);
            }
            if missing_handler_kind.is_none() && jit_kind == "groping_error" {
                missing_handler_kind = Some("missing_jit_handler".to_string());
            }
        }
    }

    let (decision_tier, model_family) = if let Some(sid) = session_id {
        conn.query_row(
            "SELECT decision_tier_used, model_family FROM harness_session_diagnostics WHERE session_id = ?1 AND tenant_id = ?2",
            params![sid, tenant_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or_else(|| ("LOCAL_FTS5_BM25".to_string(), "local_offline".to_string()))
    } else {
        conn.query_row(
            "SELECT decision_tier_used, model_family FROM harness_session_diagnostics WHERE tenant_id = ?1 ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or_else(|| ("LOCAL_FTS5_BM25".to_string(), "local_offline".to_string()))
    };

    let qc_rule_failed: Option<String> = if let Some(pid) = project_id {
        conn.query_row(
            "SELECT q.issues_json
             FROM qc_gate_runs q
             INNER JOIN projects p ON p.id = q.project_id
             WHERE q.project_id = ?1
               AND p.tenant_id = ?2
               AND p.trash_deleted_at IS NULL
               AND q.verdict = 'FAIL'
             ORDER BY q.created_at DESC LIMIT 1",
            params![pid, tenant_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|v| {
            v.as_array()
                .and_then(|arr| arr.first())
                .and_then(|item| item.get("ruleId").or_else(|| item.get("code")))
                .and_then(|s| s.as_str())
                .map(|s| s.chars().take(64).collect())
        })
    } else {
        None
    };

    sanitize_signature(&StructuredDiagnosticSignature {
        stage: normalize_diagnostic_stage(stage_override),
        official_plugins: official_plugins.into_iter().take(12).collect(),
        custom_private_count: custom_private_ids.len().min(32),
        missing_handler_kind,
        qc_rule_failed,
        decision_tier,
        model_family_bucket: model_family,
    })
}

/// `POST /api/v1/telemetry/sanitized-ticket/preview`
pub async fn handle_preview_sanitized_ticket(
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
    if body.len() > MAX_TELEMETRY_EVENT_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Preview payload exceeds 64 KiB limit",
            Some("body"),
            request_id,
        );
    }
    let req: SanitizedTicketPreviewRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid sanitized-ticket preview payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };
    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(
        move || -> Result<SanitizedTicketPreviewData, (StatusCode, &'static str, String)> {
            let project_id = req
                .project_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            verify_project_owned_by_tenant(&pool, &tenant_id, project_id)?;
            let session_id = req
                .session_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let signature = build_signature_from_db(
                &pool,
                &tenant_id,
                project_id,
                session_id,
                req.stage.as_deref(),
            );
            let (scrubbed_note, redaction_count) = scrub_diagnostic_note(&req.user_note);
            let prefs = get_telemetry_preferences_for_tenant(&pool, &tenant_id).ok();
            let telemetry_opt_in_enabled = prefs.is_some_and(|p| p.effective_enabled);
            Ok(SanitizedTicketPreviewData {
                signature,
                scrubbed_note,
                redaction_count,
                telemetry_opt_in_enabled,
            })
        },
    )
    .await;

    match res {
        Ok(Ok(data)) => json_ok(StatusCode::OK, data, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, Some("projectId"), request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Sanitized ticket preview worker failed",
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/telemetry/sanitized-ticket/submit`
pub async fn handle_submit_sanitized_ticket(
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
    if body.len() > MAX_TELEMETRY_EVENT_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Ticket submit payload exceeds 64 KiB limit",
            Some("body"),
            request_id,
        );
    }
    let req: SanitizedTicketSubmitRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid sanitized-ticket submit payload: {e}"),
                Some("body"),
                request_id,
            );
        }
    };
    if !req.confirmed {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Explicit user confirmation (confirmed=true) is required before sending sanitized ticket",
            Some("confirmed"),
            request_id,
        );
    }

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<Result<SanitizedTicketSubmitData, SupportEdgeError>, (StatusCode, &'static str, String)> {
        let project_id = req
            .project_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        verify_project_owned_by_tenant(&pool, &tenant_id, project_id)?;
        let env_override = TelemetryEnvOverride::from_process_env();
        if let Some(reason) = env_override.locked_reason() {
            return Ok(Ok(SanitizedTicketSubmitData {
                ticket_id: format!("blocked-{}", Uuid::new_v4()),
                queued: false,
                blocked_reason: Some(reason),
            }));
        }
        let prefs = match get_telemetry_preferences_for_tenant(&pool, &tenant_id) {
            Ok(p) => p,
            Err(e) => return Ok(Err(e)),
        };
        if !prefs.effective_enabled {
            return Ok(Ok(SanitizedTicketSubmitData {
                ticket_id: format!("blocked-{}", Uuid::new_v4()),
                queued: false,
                blocked_reason: Some(
                    prefs
                        .locked_reason
                        .unwrap_or_else(|| "telemetry_opt_out".to_string()),
                ),
            }));
        }

        let safe_sig = sanitize_signature(&req.signature);
        let (note_scrubbed, _) = scrub_diagnostic_note(&req.scrubbed_note);
        let raw_payload = serde_json::json!({
            "signature": safe_sig,
            "scrubbedNote": note_scrubbed,
        });
        let (layer1, _) = scrub_json_value(&raw_payload);
        let (layer2, _) = scrub_json_server_pii(&layer1);
        let outbox_res = match enqueue_telemetry_event_for_tenant(
            &pool,
            &tenant_id,
            &EnqueueTelemetryInput {
                channel: "cowok_ai".to_string(),
                event_group: "reliability_errors".to_string(),
                event_name: "sanitized_diagnostic_ticket".to_string(),
                payload: layer2,
            },
        ) {
            Ok(r) => r,
            Err(e) => return Ok(Err(e)),
        };
        Ok(Ok(SanitizedTicketSubmitData {
            ticket_id: outbox_res
                .event_id
                .unwrap_or_else(|| format!("blocked-{}", Uuid::new_v4())),
            queued: outbox_res.queued,
            blocked_reason: if outbox_res.queued {
                None
            } else {
                Some("telemetry_opt_out".to_string())
            },
        }))
    })
    .await;

    match res {
        Ok(Ok(Ok(data))) => json_ok(StatusCode::OK, data, request_id),
        Ok(Ok(Err(err))) => map_support_edge_error(err, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, Some("projectId"), request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Sanitized ticket submit worker failed",
            None,
            request_id,
        ),
    }
}

#[cfg(test)]
mod visibility_catalog_tests {
    use super::classify_visibility_bucket;

    #[test]
    fn built_in_design_craft_skills_and_lessons_classify_as_official_catalog() {
        for official_id in [
            "surface-shader-fx",
            "parametric-motion-choreography",
            "de-prep-media",
            "surface-skins-oklch",
            "creative-direction",
            "21-python-raster-and-hybrid-media-pipeline",
            "22-bounded-visual-design-loop-and-live-verify",
            "23-two-tier-deliverable-specs-and-docx-intake",
        ] {
            assert_eq!(
                classify_visibility_bucket(official_id),
                "official_catalog",
                "expected {official_id} to classify as official_catalog"
            );
        }
        assert_eq!(
            classify_visibility_bucket("org-private-custom-skill"),
            "custom_private"
        );
    }

    #[test]
    fn consecutive_turn_unused_skill_promotes_to_re_requested() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE harness_plugin_usage_events (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                entity_kind TEXT NOT NULL,
                entity_id TEXT NOT NULL,
                jit_hit_kind TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )
        .unwrap();
        let t1 = 1_700_000_000_000_i64;
        let t2 = t1 + 60_000;
        conn.execute(
            "INSERT INTO harness_plugin_usage_events VALUES ('1', 't1', 'p1', 's1', 'skill', 'map-userflow', 'injected_unused', ?1)",
            rusqlite::params![t1],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO harness_plugin_usage_events VALUES ('2', 't1', 'p1', 's1', 'skill', 'sketch-monochrome', 'first_try_hit', ?1)",
            rusqlite::params![t1],
        )
        .unwrap();

        let prev = super::load_prev_turn_unapplied_entities(&conn, "t1", "p1", "s1", t2);
        assert!(prev.contains(&("skill".to_string(), "map-userflow".to_string())));
        assert!(!prev.contains(&("skill".to_string(), "sketch-monochrome".to_string())));

        assert_eq!(
            super::resolve_effective_jit_hit_kind(
                "injected_unused",
                "skill",
                "map-userflow",
                &prev
            ),
            "re_requested"
        );
        assert_eq!(
            super::resolve_effective_jit_hit_kind("first_try_hit", "skill", "map-userflow", &prev),
            "first_try_hit"
        );
        assert_eq!(
            super::resolve_effective_jit_hit_kind(
                "injected_unused",
                "skill",
                "sketch-monochrome",
                &prev
            ),
            "injected_unused"
        );
        let empty_other_sess =
            super::load_prev_turn_unapplied_entities(&conn, "t1", "p1", "s2", t2);
        assert!(empty_other_sess.is_empty());
    }
}
