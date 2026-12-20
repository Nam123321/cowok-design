-- V57__epic18_wave3_byos_threads_and_fts5_rag.sql
-- Story 18.3 (Epic 18 Wave 3):
-- 1. session_provider_threads: decoupled BYOS CLI external thread tracking + Linear-Ancestor Gate metadata.
-- 2. project_input_chunks + project_input_chunks_fts: tenant/project-scoped FTS5 RAG over .cowok-design/inputs/*.

CREATE TABLE IF NOT EXISTS session_provider_threads (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    adapter_id TEXT NOT NULL,
    profile_key TEXT NOT NULL DEFAULT 'default',
    external_thread_id TEXT,
    thread_epoch INTEGER NOT NULL DEFAULT 1,
    head_turn_id TEXT,
    last_synced_seq INTEGER NOT NULL DEFAULT 0,
    updated_at_ms BIGINT NOT NULL,
    UNIQUE(tenant_id, session_id, adapter_id, profile_key)
);

CREATE INDEX IF NOT EXISTS idx_session_provider_threads_lookup
    ON session_provider_threads(tenant_id, project_id, session_id);

CREATE TABLE IF NOT EXISTS project_input_chunks (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_relpath TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    content_text TEXT NOT NULL,
    content_sha256 TEXT NOT NULL,
    quarantine_status TEXT NOT NULL DEFAULT 'clean' CHECK (quarantine_status IN ('clean', 'quarantined', 'blocked')),
    created_at_ms BIGINT NOT NULL,
    UNIQUE(project_id, file_relpath, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_project_input_chunks_scope
    ON project_input_chunks(tenant_id, project_id, quarantine_status);

CREATE VIRTUAL TABLE IF NOT EXISTS project_input_chunks_fts USING fts5(
    chunk_id UNINDEXED,
    tenant_id UNINDEXED,
    project_id UNINDEXED,
    file_relpath,
    content_text,
    tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS orchestrator_waves (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    wave_index INTEGER NOT NULL CHECK (wave_index >= 1 AND wave_index <= 3),
    max_waves INTEGER NOT NULL CHECK (max_waves >= 1 AND max_waves <= 3),
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'halted_cost_ceiling', 'halted_repetition_breaker', 'halted_max_waves')),
    cumulative_tokens INTEGER NOT NULL DEFAULT 0,
    cumulative_cost_micros BIGINT NOT NULL DEFAULT 0,
    output_sha256 TEXT NOT NULL,
    checkpoint_json TEXT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    UNIQUE(tenant_id, project_id, session_id, wave_index)
);

CREATE INDEX IF NOT EXISTS idx_orchestrator_waves_scope
    ON orchestrator_waves(tenant_id, project_id, session_id, wave_index);
