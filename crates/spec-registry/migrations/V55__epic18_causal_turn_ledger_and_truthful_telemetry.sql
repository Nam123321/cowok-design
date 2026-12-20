-- V55__epic18_causal_turn_ledger_and_truthful_telemetry.sql
-- Story 18.1 (ADR-010 Wave 1):
-- 1. Causal append-only session_turns ledger (branch_epoch + superseded_at_ms + idempotency_key + 0-base64 cas_media_refs_json).
-- 2. Immutable epoch-pinned session_compaction_anchors.
-- 3. Persistent Gemini explicit cache handle registry (keyed by full zone1_prefix_sha256).
-- 4. Additive branch_epoch & truthful v2 telemetry columns on chat_sessions and harness_session_diagnostics.

ALTER TABLE chat_sessions ADD COLUMN active_branch_epoch INTEGER NOT NULL DEFAULT 1;

ALTER TABLE harness_session_diagnostics ADD COLUMN telemetry_schema_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE harness_session_diagnostics ADD COLUMN telemetry_source TEXT NOT NULL DEFAULT 'unmeasured_cli';
ALTER TABLE harness_session_diagnostics ADD COLUMN provider_input_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_session_diagnostics ADD COLUMN provider_output_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_session_diagnostics ADD COLUMN provider_cache_read_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_session_diagnostics ADD COLUMN provider_cache_creation_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_session_diagnostics ADD COLUMN recall_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_session_diagnostics ADD COLUMN stall_breaker_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS session_turns (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    seq_no INTEGER NOT NULL CHECK(seq_no >= 1),
    parent_turn_id TEXT,
    branch_epoch INTEGER NOT NULL DEFAULT 1 CHECK(branch_epoch >= 1),
    superseded_at_ms BIGINT,
    idempotency_key TEXT,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'tool', 'compaction')),
    provider_id TEXT,
    model_id TEXT,
    content_text TEXT NOT NULL,
    cas_media_refs_json TEXT NOT NULL DEFAULT '[]',
    tool_calls_json TEXT,
    tool_results_json TEXT,
    token_in INTEGER,
    token_out INTEGER,
    cache_read_tokens INTEGER,
    cache_creation_tokens INTEGER,
    telemetry_source TEXT NOT NULL DEFAULT 'unmeasured_cli' CHECK(telemetry_source IN ('provider_actual', 'unmeasured_cli', 'estimated')),
    created_at_ms BIGINT NOT NULL,
    UNIQUE(session_id, branch_epoch, seq_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_session_turns_idempotency
    ON session_turns(session_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_session_turns_active
    ON session_turns(session_id, branch_epoch, superseded_at_ms, seq_no);

CREATE INDEX IF NOT EXISTS idx_session_turns_tenant_session
    ON session_turns(tenant_id, session_id, created_at_ms);

CREATE TABLE IF NOT EXISTS session_compaction_anchors (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    branch_epoch INTEGER NOT NULL DEFAULT 1 CHECK(branch_epoch >= 1),
    compaction_epoch INTEGER NOT NULL CHECK(compaction_epoch >= 1),
    up_to_seq INTEGER NOT NULL CHECK(up_to_seq >= 1),
    summary_md TEXT NOT NULL,
    summary_sha256 TEXT NOT NULL,
    compiler_version TEXT NOT NULL DEFAULT 'v2-causal',
    source_model_id TEXT,
    created_at_ms BIGINT NOT NULL,
    UNIQUE(session_id, branch_epoch, compaction_epoch)
);

CREATE INDEX IF NOT EXISTS idx_session_compaction_lookup
    ON session_compaction_anchors(tenant_id, session_id, branch_epoch, compaction_epoch);

CREATE TABLE IF NOT EXISTS gemini_cache_handles (
    cache_key_sha256 TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    zone1_prefix_sha256 TEXT NOT NULL,
    cache_name TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    created_at_ms BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gemini_cache_handles_expiry
    ON gemini_cache_handles(tenant_id, project_id, model_id, expires_at_ms);
