-- @story purge-mocks-real-engines-v34
-- @implements V34 Additive SQLite WAL DDL for workbench sessions (pinned/standalone scope),
--   project canvas tabs persistence, and dashboard chart drafts persistence.
-- Additive columns on chat_sessions (is_pinned, session_scope) are applied idempotently
-- via pool.rs::apply_v34_columns() prior to executing this SQL batch.

CREATE TABLE IF NOT EXISTS project_canvas_tabs (
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    tabs_json TEXT NOT NULL DEFAULT '[]',
    active_tab_id TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_canvas_tabs_project
    ON project_canvas_tabs (project_id);

CREATE TABLE IF NOT EXISTS dashboard_chart_drafts (
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    draft_key TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, project_id, draft_key)
);

CREATE INDEX IF NOT EXISTS idx_dashboard_chart_drafts_project
    ON dashboard_chart_drafts (project_id, updated_at DESC);

UPDATE chat_sessions
SET session_scope = 'standalone'
WHERE project_id LIKE '__workbench_default__%';
