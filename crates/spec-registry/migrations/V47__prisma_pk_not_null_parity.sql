-- V47__prisma_pk_not_null_parity.sql
-- Enforce explicit NOT NULL on the 11 SQLite TEXT PRIMARY KEY tables so PRAGMA table_info().notnull == 1
-- matches ADR-091 Prisma schema parity (Prisma 7.8.0 validate / migrate diff --exit-code).
-- Runs safely under PRAGMA foreign_keys = OFF (12-Step table rebuild pattern matching V44).

-- Rebuild byos_accounts with explicit NOT NULL primary key
CREATE TABLE "byos_accounts_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL,
    provider_id TEXT NOT NULL CHECK (
        provider_id IN (
            'agy',
            'claude',
            'codex',
            'github-copilot',
            'ollama',
            'openai',
            'anthropic',
            'gemini',
            'deepseek',
            'openrouter'
        )
    ),
    account_label TEXT NOT NULL,
    profile_key TEXT NOT NULL DEFAULT 'default',
    profile_isolation_mode TEXT NOT NULL DEFAULT 'ISOLATED_HOME' CHECK (
        profile_isolation_mode IN (
            'ISOLATED_HOME',
            'NATIVE_CLI_SWITCH',
            'SHARED_OS_KEYCHAIN',
            'LOCAL_DAEMON'
        )
    ),
    auth_method TEXT NOT NULL,
    credential_ref TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    switch_policy TEXT NOT NULL DEFAULT 'manual_only' CHECK (switch_policy = 'manual_only'),
    cooldown_until INTEGER,
    last_error_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(tenant_id, provider_id, account_label),
    UNIQUE(tenant_id, provider_id, profile_key)
);
INSERT INTO "byos_accounts_v47_new" ("id", "tenant_id", "provider_id", "account_label", "profile_key", "profile_isolation_mode", "auth_method", "credential_ref", "is_active", "switch_policy", "cooldown_until", "last_error_code", "created_at", "updated_at") SELECT "id", "tenant_id", "provider_id", "account_label", "profile_key", "profile_isolation_mode", "auth_method", "credential_ref", "is_active", "switch_policy", "cooldown_until", "last_error_code", "created_at", "updated_at" FROM "byos_accounts";
DROP TABLE "byos_accounts";
ALTER TABLE "byos_accounts_v47_new" RENAME TO "byos_accounts";
CREATE INDEX IF NOT EXISTS idx_byos_accounts_tenant_provider
    ON byos_accounts(tenant_id, provider_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_byos_accounts_single_active
    ON byos_accounts(tenant_id, provider_id)
    WHERE is_active = 1;

-- Rebuild cas_blobs with explicit NOT NULL primary key
CREATE TABLE "cas_blobs_v47_new" (
    sha256 TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    mime_type TEXT NOT NULL,
    file_ext TEXT NOT NULL CHECK (file_ext IN ('csv','tsv','xlsx','fig','pdf','png','svg','txt','md')),
    storage_relpath TEXT NOT NULL,
    ref_count INTEGER NOT NULL DEFAULT 1 CHECK (ref_count >= 0),
    gc_lease_until BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);
INSERT INTO "cas_blobs_v47_new" ("sha256", "tenant_id", "byte_size", "mime_type", "file_ext", "storage_relpath", "ref_count", "gc_lease_until", "created_at") SELECT "sha256", "tenant_id", "byte_size", "mime_type", "file_ext", "storage_relpath", "ref_count", "gc_lease_until", "created_at" FROM "cas_blobs";
DROP TABLE "cas_blobs";
ALTER TABLE "cas_blobs_v47_new" RENAME TO "cas_blobs";
CREATE INDEX IF NOT EXISTS idx_cas_blobs_gc ON cas_blobs (gc_lease_until, ref_count);

-- Rebuild change_proposals with explicit NOT NULL primary key
CREATE TABLE "change_proposals_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    spec_key TEXT NOT NULL,
    diff_content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
, tenant_id TEXT NOT NULL DEFAULT 'local-default', intent_id TEXT, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', files_json TEXT NOT NULL DEFAULT '[]', validation_status TEXT NOT NULL DEFAULT 'unverified', validation_checks_json TEXT NOT NULL DEFAULT '[]', node_id TEXT, batch_id TEXT, composite_scope_key TEXT NOT NULL DEFAULT '', content_mode TEXT NOT NULL DEFAULT 'full_file', base_file_hashes_json TEXT NOT NULL DEFAULT '{}', visual_diff_json TEXT NOT NULL DEFAULT '{}', gate_receipt_id TEXT, source_comment_id TEXT);
INSERT INTO "change_proposals_v47_new" ("id", "project_id", "spec_key", "diff_content", "status", "created_at", "updated_at", "tenant_id", "intent_id", "title", "description", "files_json", "validation_status", "validation_checks_json", "node_id", "batch_id", "composite_scope_key", "content_mode", "base_file_hashes_json", "visual_diff_json", "gate_receipt_id", "source_comment_id") SELECT "id", "project_id", "spec_key", "diff_content", "status", "created_at", "updated_at", "tenant_id", "intent_id", "title", "description", "files_json", "validation_status", "validation_checks_json", "node_id", "batch_id", "composite_scope_key", "content_mode", "base_file_hashes_json", "visual_diff_json", "gate_receipt_id", "source_comment_id" FROM "change_proposals";
DROP TABLE "change_proposals";
ALTER TABLE "change_proposals_v47_new" RENAME TO "change_proposals";
CREATE INDEX IF NOT EXISTS change_proposals_project_updated_idx
    ON change_proposals(project_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_change_proposals_project_node
    ON change_proposals(project_id, node_id);

-- Rebuild chat_sessions with explicit NOT NULL primary key
CREATE TABLE "chat_sessions_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    model_provider TEXT NOT NULL DEFAULT 'default',
    created_at BIGINT NOT NULL DEFAULT (strftime('%s', 'now') * 1000),
    updated_at BIGINT NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
, archived_at BIGINT, tenant_id TEXT NOT NULL DEFAULT 'local-default', forked_from_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL, forked_from_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL, is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)), session_scope TEXT NOT NULL DEFAULT 'project' CHECK (session_scope IN ('project', 'standalone')));
INSERT INTO "chat_sessions_v47_new" ("id", "project_id", "title", "model_provider", "created_at", "updated_at", "archived_at", "tenant_id", "forked_from_session_id", "forked_from_message_id", "is_pinned", "session_scope") SELECT "id", "project_id", "title", "model_provider", "created_at", "updated_at", "archived_at", "tenant_id", "forked_from_session_id", "forked_from_message_id", "is_pinned", "session_scope" FROM "chat_sessions";
DROP TABLE "chat_sessions";
ALTER TABLE "chat_sessions_v47_new" RENAME TO "chat_sessions";
CREATE INDEX IF NOT EXISTS chat_sessions_project_idx ON chat_sessions(project_id);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_project ON chat_sessions(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_forked_from
    ON chat_sessions(forked_from_session_id, forked_from_message_id);

-- Rebuild eval_canary_experiments with explicit NOT NULL primary key
CREATE TABLE "eval_canary_experiments_v47_new" (
    experiment_key TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    treatment_version TEXT NOT NULL,
    control_version TEXT NOT NULL,
    canary_percent INTEGER NOT NULL CHECK (canary_percent BETWEEN 0 AND 100),
    cohort_sample_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('active', 'promoted', 'rolled_back', 'paused')),
    rollback_reason TEXT,
    updated_at INTEGER NOT NULL
);
INSERT INTO "eval_canary_experiments_v47_new" ("experiment_key", "tenant_id", "treatment_version", "control_version", "canary_percent", "cohort_sample_count", "status", "rollback_reason", "updated_at") SELECT "experiment_key", "tenant_id", "treatment_version", "control_version", "canary_percent", "cohort_sample_count", "status", "rollback_reason", "updated_at" FROM "eval_canary_experiments";
DROP TABLE "eval_canary_experiments";
ALTER TABLE "eval_canary_experiments_v47_new" RENAME TO "eval_canary_experiments";

-- Rebuild github_pull_requests with explicit NOT NULL primary key
CREATE TABLE "github_pull_requests_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    pr_number INTEGER NOT NULL,
    branch_name TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, tenant_id TEXT NOT NULL DEFAULT 'local-default', pr_url TEXT NOT NULL DEFAULT '', snapshot_id TEXT REFERENCES version_snapshots(id) ON DELETE SET NULL, handoff_manifest_sha256 TEXT NOT NULL DEFAULT '', visual_diff_summary_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(project_id, pr_number)
);
INSERT INTO "github_pull_requests_v47_new" ("id", "project_id", "pr_number", "branch_name", "title", "status", "created_at", "updated_at", "tenant_id", "pr_url", "snapshot_id", "handoff_manifest_sha256", "visual_diff_summary_json") SELECT "id", "project_id", "pr_number", "branch_name", "title", "status", "created_at", "updated_at", "tenant_id", "pr_url", "snapshot_id", "handoff_manifest_sha256", "visual_diff_summary_json" FROM "github_pull_requests";
DROP TABLE "github_pull_requests";
ALTER TABLE "github_pull_requests_v47_new" RENAME TO "github_pull_requests";
CREATE INDEX IF NOT EXISTS idx_github_prs_snapshot
    ON github_pull_requests(snapshot_id);

-- Rebuild harness_plugin_usage_events with explicit NOT NULL primary key
CREATE TABLE "harness_plugin_usage_events_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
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
INSERT INTO "harness_plugin_usage_events_v47_new" ("id", "tenant_id", "project_id", "session_id", "stage_name", "entity_kind", "entity_id", "visibility_bucket", "jit_hit_kind", "applied_to_output", "tokens_in", "tokens_out", "cached_tokens", "latency_ms", "created_at") SELECT "id", "tenant_id", "project_id", "session_id", "stage_name", "entity_kind", "entity_id", "visibility_bucket", "jit_hit_kind", "applied_to_output", "tokens_in", "tokens_out", "cached_tokens", "latency_ms", "created_at" FROM "harness_plugin_usage_events";
DROP TABLE "harness_plugin_usage_events";
ALTER TABLE "harness_plugin_usage_events_v47_new" RENAME TO "harness_plugin_usage_events";
CREATE INDEX IF NOT EXISTS idx_harness_usage_proj_entity
    ON harness_plugin_usage_events(tenant_id, project_id, entity_kind, created_at);

-- Rebuild project_boundaries with explicit NOT NULL primary key
CREATE TABLE "project_boundaries_v47_new" (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    boundary_type TEXT NOT NULL DEFAULT 'managed_scratch',
    workspace_path TEXT NOT NULL DEFAULT '',
    config_dir TEXT NOT NULL DEFAULT '.cowok-design',
    is_git_repository INTEGER NOT NULL DEFAULT 0,
    promoted_at BIGINT,
    allowed_extensions_json TEXT NOT NULL DEFAULT '["md"]',
    max_file_size_bytes INTEGER NOT NULL DEFAULT 10485760,
    created_at BIGINT NOT NULL DEFAULT (strftime('%s', 'now') * 1000),
    updated_at BIGINT NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
);
INSERT INTO "project_boundaries_v47_new" ("project_id", "boundary_type", "workspace_path", "config_dir", "is_git_repository", "promoted_at", "allowed_extensions_json", "max_file_size_bytes", "created_at", "updated_at") SELECT "project_id", "boundary_type", "workspace_path", "config_dir", "is_git_repository", "promoted_at", "allowed_extensions_json", "max_file_size_bytes", "created_at", "updated_at" FROM "project_boundaries";
DROP TABLE "project_boundaries";
ALTER TABLE "project_boundaries_v47_new" RENAME TO "project_boundaries";

-- Rebuild project_workspace_files with explicit NOT NULL primary key
CREATE TABLE "project_workspace_files_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    file_sha256 TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, content TEXT NOT NULL DEFAULT '',
    UNIQUE(project_id, relative_path)
);
INSERT INTO "project_workspace_files_v47_new" ("id", "project_id", "relative_path", "file_sha256", "byte_size", "created_at", "updated_at", "content") SELECT "id", "project_id", "relative_path", "file_sha256", "byte_size", "created_at", "updated_at", "content" FROM "project_workspace_files";
DROP TABLE "project_workspace_files";
ALTER TABLE "project_workspace_files_v47_new" RENAME TO "project_workspace_files";
CREATE INDEX IF NOT EXISTS project_workspace_files_project_path_idx
    ON project_workspace_files(project_id, relative_path);

-- Rebuild spec_tombstones with explicit NOT NULL primary key
CREATE TABLE "spec_tombstones_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    spec_key TEXT NOT NULL,
    deleted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_by TEXT NOT NULL,
    content_sha256_at_deletion TEXT NOT NULL,
    UNIQUE(project_id, spec_key)
);
INSERT INTO "spec_tombstones_v47_new" ("id", "project_id", "spec_key", "deleted_at", "deleted_by", "content_sha256_at_deletion") SELECT "id", "project_id", "spec_key", "deleted_at", "deleted_by", "content_sha256_at_deletion" FROM "spec_tombstones";
DROP TABLE "spec_tombstones";
ALTER TABLE "spec_tombstones_v47_new" RENAME TO "spec_tombstones";

-- Rebuild version_snapshots with explicit NOT NULL primary key
CREATE TABLE "version_snapshots_v47_new" (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    snapshot_tag TEXT NOT NULL,
    manifest_sha256 TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, tenant_id TEXT NOT NULL DEFAULT 'local-default', version_tag TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', trigger TEXT NOT NULL DEFAULT 'manual', tree_sha256 TEXT NOT NULL DEFAULT '', files_json TEXT NOT NULL DEFAULT '[]', proposal_id TEXT REFERENCES change_proposals(id) ON DELETE SET NULL, parent_snapshot_id TEXT REFERENCES version_snapshots(id) ON DELETE SET NULL, chat_artifact_snapshot_id TEXT REFERENCES chat_artifact_snapshots(id) ON DELETE SET NULL,
    UNIQUE(project_id, snapshot_tag)
);
INSERT INTO "version_snapshots_v47_new" ("id", "project_id", "snapshot_tag", "manifest_sha256", "created_at", "updated_at", "tenant_id", "version_tag", "label", "description", "trigger", "tree_sha256", "files_json", "proposal_id", "parent_snapshot_id", "chat_artifact_snapshot_id") SELECT "id", "project_id", "snapshot_tag", "manifest_sha256", "created_at", "updated_at", "tenant_id", "version_tag", "label", "description", "trigger", "tree_sha256", "files_json", "proposal_id", "parent_snapshot_id", "chat_artifact_snapshot_id" FROM "version_snapshots";
DROP TABLE "version_snapshots";
ALTER TABLE "version_snapshots_v47_new" RENAME TO "version_snapshots";
CREATE INDEX IF NOT EXISTS version_snapshots_project_created_idx
    ON version_snapshots(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_version_snapshots_proposal
    ON version_snapshots(proposal_id);
CREATE INDEX IF NOT EXISTS idx_version_snapshots_parent
    ON version_snapshots(parent_snapshot_id);
