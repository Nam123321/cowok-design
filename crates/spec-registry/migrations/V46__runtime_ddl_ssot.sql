-- V46__runtime_ddl_ssot.sql
-- Story M2-P2: Move runtime-only DDL into canonical SQLite WAL migrations SSOT.
-- Ensures project_ux_patterns is provisioned cleanly at migration time alongside
-- idempotent qc_gate_runs.metrics_json & export_bundle_runs.tenant_id columns in pool.rs.

CREATE TABLE IF NOT EXISTS project_ux_patterns (
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    patterns_json TEXT NOT NULL DEFAULT '[]',
    selected_navigation TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    locked_at BIGINT,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_ux_patterns_project
    ON project_ux_patterns (project_id);
