-- V45__qc_gate_runs_tenant_id.sql
-- Story M2-P0: Add tenant_id isolation column to qc_gate_runs, backfill from projects,
-- index by (tenant_id, project_id, created_at DESC), and keep legacy inserts without tenant_id synced.

ALTER TABLE qc_gate_runs ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'local-default';

UPDATE qc_gate_runs
SET tenant_id = COALESCE(
    (SELECT p.tenant_id FROM projects p WHERE p.id = qc_gate_runs.project_id),
    'local-default'
);

CREATE INDEX IF NOT EXISTS idx_qc_gate_runs_tenant_project
    ON qc_gate_runs (tenant_id, project_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_qc_gate_runs_sync_tenant
AFTER INSERT ON qc_gate_runs
WHEN NEW.tenant_id = 'local-default' OR TRIM(NEW.tenant_id) = ''
BEGIN
    UPDATE qc_gate_runs
    SET tenant_id = COALESCE(
        (SELECT p.tenant_id FROM projects p WHERE p.id = NEW.project_id),
        'local-default'
    )
    WHERE id = NEW.id
      AND EXISTS (
          SELECT 1 FROM projects p
          WHERE p.id = NEW.project_id
            AND p.tenant_id != 'local-default'
      );
END;
