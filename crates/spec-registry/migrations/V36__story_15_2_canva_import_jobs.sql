-- V36__story_15_2_canva_import_jobs.sql
-- Story 15.2: Verified Multi-Tool Design Export — Canva Connect Design Import Job Ledger
-- Persists bounded asynchronous Canva Connect POST /v1/imports job state, idempotency key,
-- attempt counts, and daemon restart recovery (polling -> failed_retryable).
-- Zero-Secret Invariant: OAuth access_token, refresh_token, and PKCE code_verifier are NEVER stored here.

CREATE TABLE IF NOT EXISTS canva_import_jobs (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    external_job_id TEXT,
    design_url TEXT,
    title TEXT NOT NULL,
    export_profile TEXT NOT NULL,
    artifact_sha256 TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_poll_at BIGINT NOT NULL DEFAULT 0,
    error_code TEXT,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'uploading', 'polling', 'completed', 'failed_retryable', 'failed_terminal')),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE (tenant_id, project_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_canva_import_jobs_status_poll
    ON canva_import_jobs (status, next_poll_at);

CREATE INDEX IF NOT EXISTS idx_canva_import_jobs_tenant_project
    ON canva_import_jobs (tenant_id, project_id);

-- Extend export_bundle_runs format CHECK constraint to record FIGMA_SCENE and CANVA_READY audit runs.
CREATE TABLE IF NOT EXISTS export_bundle_runs_v36 (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    audience_mode TEXT NOT NULL CHECK (audience_mode IN ('SHARE_PRESENT', 'DEVELOPER_HANDOFF')),
    format TEXT NOT NULL CHECK (format IN ('OFFLINE_HTML', 'VECTOR_PDF', 'PLUGIN_PPTX', 'DEV_HANDOFF_BUNDLE', 'FIGMA_SCENE', 'CANVA_READY')),
    file_name TEXT NOT NULL,
    artifact_sha256 TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    external_cdn_refs_count INTEGER NOT NULL DEFAULT 0,
    qc_gate_status TEXT NOT NULL,
    qc_override_acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (qc_override_acknowledged IN (0, 1)),
    plugin_status TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
    created_at BIGINT NOT NULL
);

INSERT OR IGNORE INTO export_bundle_runs_v36 (
    id, tenant_id, project_id, audience_mode, format, file_name, artifact_sha256,
    byte_size, external_cdn_refs_count, qc_gate_status, qc_override_acknowledged, plugin_status, created_at
)
SELECT id, tenant_id, project_id, audience_mode, format, file_name, artifact_sha256,
       byte_size, external_cdn_refs_count, qc_gate_status, qc_override_acknowledged, plugin_status, created_at
FROM export_bundle_runs;

DROP TABLE export_bundle_runs;
ALTER TABLE export_bundle_runs_v36 RENAME TO export_bundle_runs;

CREATE INDEX IF NOT EXISTS idx_export_bundle_runs_tenant_project_created
    ON export_bundle_runs (tenant_id, project_id, created_at DESC);
