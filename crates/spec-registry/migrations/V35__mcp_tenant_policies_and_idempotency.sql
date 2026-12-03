-- @story cowok-mcp-jit-v35
-- @implements V35 Additive SQLite WAL DDL for tenant-scoped MCP tool policies,
--   tenant-isolated MCP activity/backups, durable MCP idempotency ledger,
--   and Cognitive Stage 3 UX Pattern Lock persistence (`project_ux_patterns`).
-- Additive tenant_id columns on mcp_external_activity_logs and mcp_host_install_backups
-- are applied idempotently via pool.rs::apply_v35_columns() prior to executing this SQL batch.

CREATE TABLE mcp_tool_policies_v35 (
    tenant_id TEXT NOT NULL DEFAULT 'default',
    tool_name TEXT NOT NULL,
    permission_tier TEXT NOT NULL CHECK (permission_tier IN ('READ_ONLY','INSPECT','REVISE_PROPOSE','HUMAN_ONLY')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    mcp_callable INTEGER NOT NULL DEFAULT 1 CHECK (mcp_callable IN (0, 1)),
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, tool_name),
    CHECK (permission_tier <> 'HUMAN_ONLY' OR mcp_callable = 0)
);

INSERT INTO mcp_tool_policies_v35 (tenant_id, tool_name, permission_tier, enabled, mcp_callable, updated_at)
SELECT 'default', tool_name, permission_tier, enabled, mcp_callable, updated_at
FROM mcp_tool_policies;

DROP TABLE mcp_tool_policies;
ALTER TABLE mcp_tool_policies_v35 RENAME TO mcp_tool_policies;

CREATE INDEX IF NOT EXISTS idx_mcp_activity_tenant_created
    ON mcp_external_activity_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_backups_tenant_created
    ON mcp_host_install_backups (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mcp_idempotency_records (
    tenant_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, idempotency_key, tool_name)
);

CREATE INDEX IF NOT EXISTS idx_mcp_idempotency_created
    ON mcp_idempotency_records (created_at DESC);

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
