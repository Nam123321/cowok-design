-- V37__story_16_2_unified_decision_provider_prefs.sql
-- Story 16.2: Unified Decision Engine Preferences & Multi-Account BYOS ManualOnly Registry
-- Enforces fail-closed default decision_mode = 'local_only' and switch_policy = 'manual_only'.

CREATE TABLE IF NOT EXISTS decision_engine_prefs (
    tenant_id TEXT NOT NULL,
    project_id TEXT NOT NULL DEFAULT '__global__',
    decision_mode TEXT NOT NULL DEFAULT 'local_only' CHECK (decision_mode IN ('local_only', 'third_party_allowed')),
    selected_decision_model TEXT NOT NULL DEFAULT 'typesafe_jev' CHECK (selected_decision_model IN ('typesafe_jev', 'gemini_decision_1')),
    endpoint_override TEXT,
    vault_secret_ref TEXT,
    active_status TEXT NOT NULL DEFAULT 'local_only_offline',
    allow_cross_provider_failover INTEGER NOT NULL DEFAULT 0 CHECK (allow_cross_provider_failover IN (0, 1)),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, project_id)
);

CREATE TABLE IF NOT EXISTS byos_accounts (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    provider_id TEXT NOT NULL CHECK (provider_id IN ('agy', 'claude', 'codex', 'openai', 'anthropic', 'gemini', 'deepseek', 'openrouter')),
    account_label TEXT NOT NULL,
    auth_method TEXT NOT NULL,
    credential_ref TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    switch_policy TEXT NOT NULL DEFAULT 'manual_only' CHECK (switch_policy = 'manual_only'),
    cooldown_until INTEGER,
    last_error_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(tenant_id, provider_id, account_label)
);

CREATE INDEX IF NOT EXISTS idx_byos_accounts_tenant_provider
    ON byos_accounts(tenant_id, provider_id, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS idx_byos_accounts_single_active
    ON byos_accounts(tenant_id, provider_id)
    WHERE is_active = 1;
