-- V41__story_17_1_effective_plugin_rbac_state.sql
CREATE TABLE IF NOT EXISTS effective_plugin_states (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    workspace_id TEXT NOT NULL DEFAULT 'default',
    plugin_id TEXT NOT NULL,
    source_kind TEXT NOT NULL CHECK (source_kind IN ('DEFAULT_BUILTIN', 'LOCAL_JIT_PACK', 'UPSTREAM_MCP', 'EXTERNAL_CLI_PEER', 'RECOMMENDED_GITHUB', 'USER_CUSTOM')),
    enabled INTEGER NOT NULL DEFAULT 1,
    quarantined INTEGER NOT NULL DEFAULT 0,
    quarantine_reason TEXT,
    min_license_tier TEXT NOT NULL DEFAULT 'FREE' CHECK (min_license_tier IN ('FREE', 'PRO', 'TEAM', 'ENTERPRISE')),
    min_workspace_role TEXT NOT NULL DEFAULT 'EDITOR' CHECK (min_workspace_role IN ('VIEWER', 'EDITOR', 'DESIGN_LEAD', 'OWNER')),
    allowed_commands_json TEXT NOT NULL DEFAULT '[]',
    pinned_commit_sha TEXT,
    updated_by TEXT NOT NULL DEFAULT 'system',
    updated_at BIGINT NOT NULL,
    UNIQUE(tenant_id, workspace_id, plugin_id)
);

CREATE INDEX IF NOT EXISTS idx_effective_plugin_tenant_ws
    ON effective_plugin_states(tenant_id, workspace_id, enabled, quarantined);
