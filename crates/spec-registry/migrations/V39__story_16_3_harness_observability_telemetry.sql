-- V39__story_16_3_harness_observability_telemetry.sql
-- Story 16.3: Deep Harness Observability (plugin/skill/tool/lesson usage, session diagnostics,
-- Canary A/B experiment state) and KnowledgeCard Zone-2 applied_count tracking.

CREATE TABLE IF NOT EXISTS harness_plugin_usage_events (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL DEFAULT '__global__',
    session_id TEXT NOT NULL,
    stage_name TEXT NOT NULL,
    entity_kind TEXT NOT NULL CHECK (entity_kind IN ('plugin', 'skill', 'tool', 'lesson', 'reference')),
    entity_id TEXT NOT NULL,
    visibility_bucket TEXT NOT NULL CHECK (visibility_bucket IN ('official_catalog', 'custom_private')),
    jit_hit_kind TEXT NOT NULL CHECK (jit_hit_kind IN ('first_try_hit', 're_requested', 'groping_error', 'injected_unused')),
    applied_to_output INTEGER NOT NULL DEFAULT 0,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS harness_session_diagnostics (
    session_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    adapter_kind TEXT NOT NULL,
    model_family TEXT NOT NULL,
    decision_tier_used TEXT NOT NULL,
    total_turns INTEGER NOT NULL DEFAULT 0,
    drift_turns INTEGER NOT NULL DEFAULT 0,
    drift_steps INTEGER NOT NULL DEFAULT 0,
    groping_count INTEGER NOT NULL DEFAULT 0,
    user_correction_turns INTEGER NOT NULL DEFAULT 0,
    qc_retry_count INTEGER NOT NULL DEFAULT 0,
    cache_hit_ratio_bp INTEGER NOT NULL DEFAULT 0,
    is_stateless_cli_probe INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, project_id, session_id)
);

CREATE TABLE IF NOT EXISTS eval_canary_experiments (
    experiment_key TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    treatment_version TEXT NOT NULL,
    control_version TEXT NOT NULL,
    canary_percent INTEGER NOT NULL CHECK (canary_percent BETWEEN 0 AND 100),
    cohort_sample_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('active', 'promoted', 'rolled_back', 'paused')),
    rollback_reason TEXT,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_harness_usage_proj_entity
    ON harness_plugin_usage_events(tenant_id, project_id, entity_kind, created_at);

ALTER TABLE knowledge_cards ADD COLUMN applied_count INTEGER NOT NULL DEFAULT 0;
