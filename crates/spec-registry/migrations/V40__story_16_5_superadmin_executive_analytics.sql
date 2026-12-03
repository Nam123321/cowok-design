-- V40__story_16_5_superadmin_executive_analytics.sql
-- Story 16.5: SuperAdmin Executive Analytics, User/Install/Login Lifecycle & Activity Time-Series (Zero-PII)

CREATE TABLE IF NOT EXISTS cloud_activity_rollups (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    bucket_start_ms BIGINT NOT NULL,
    granularity TEXT NOT NULL CHECK (granularity IN ('hour', 'day')),
    install_id TEXT NOT NULL,
    auth_state TEXT NOT NULL DEFAULT 'anonymous' CHECK (auth_state IN ('anonymous', 'byos_connected', 'licensed')),
    plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'team', 'enterprise')),
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('chat_turn', 'ui_generate', 'patch_edit', 'tournament', 'export_artifact', 'mcp_call')),
    transactions_count INTEGER NOT NULL DEFAULT 0 CHECK (transactions_count >= 0),
    turns_count INTEGER NOT NULL DEFAULT 0 CHECK (turns_count >= 0),
    active_duration_ms BIGINT NOT NULL DEFAULT 0 CHECK (active_duration_ms >= 0),
    sessions_count INTEGER NOT NULL DEFAULT 0 CHECK (sessions_count >= 0),
    error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
    p95_latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (p95_latency_ms >= 0),
    app_version TEXT NOT NULL DEFAULT '0.1.0',
    host_client TEXT NOT NULL DEFAULT 'standalone',
    created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cloud_activity_bucket_granularity
    ON cloud_activity_rollups(granularity, bucket_start_ms);

CREATE INDEX IF NOT EXISTS idx_cloud_activity_install_bucket
    ON cloud_activity_rollups(install_id, bucket_start_ms);

CREATE INDEX IF NOT EXISTS idx_cloud_activity_tx_type_bucket
    ON cloud_activity_rollups(transaction_type, bucket_start_ms);
