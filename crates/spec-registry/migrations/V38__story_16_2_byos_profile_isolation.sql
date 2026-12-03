-- V38__story_16_2_byos_profile_isolation.sql
-- Story 16.2: Non-destructive upgrade of byos_accounts adding real profile_key & profile_isolation_mode
-- plus flagship CLI provider IDs ('github-copilot', 'ollama') while keeping manual_only & single-active.

CREATE TABLE IF NOT EXISTS byos_accounts_v38_new (
    id TEXT PRIMARY KEY,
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

INSERT INTO byos_accounts_v38_new (
    id,
    tenant_id,
    provider_id,
    account_label,
    profile_key,
    profile_isolation_mode,
    auth_method,
    credential_ref,
    is_active,
    switch_policy,
    cooldown_until,
    last_error_code,
    created_at,
    updated_at
)
SELECT
    id,
    tenant_id,
    provider_id,
    account_label,
    CASE
        WHEN ROW_NUMBER() OVER (
            PARTITION BY tenant_id, provider_id
            ORDER BY is_active DESC, created_at ASC, id ASC
        ) = 1 THEN 'default'
        ELSE 'legacy-' || lower(substr(id, 1, 8)) || '-' || ROW_NUMBER() OVER (
            PARTITION BY tenant_id, provider_id
            ORDER BY is_active DESC, created_at ASC, id ASC
        )
    END,
    CASE
        WHEN provider_id = 'agy' THEN 'SHARED_OS_KEYCHAIN'
        WHEN provider_id = 'github-copilot' THEN 'NATIVE_CLI_SWITCH'
        WHEN provider_id = 'ollama' THEN 'LOCAL_DAEMON'
        ELSE 'ISOLATED_HOME'
    END,
    auth_method,
    credential_ref,
    is_active,
    switch_policy,
    cooldown_until,
    last_error_code,
    created_at,
    updated_at
FROM byos_accounts;

DROP TABLE byos_accounts;
ALTER TABLE byos_accounts_v38_new RENAME TO byos_accounts;

CREATE INDEX IF NOT EXISTS idx_byos_accounts_tenant_provider
    ON byos_accounts(tenant_id, provider_id, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS idx_byos_accounts_single_active
    ON byos_accounts(tenant_id, provider_id)
    WHERE is_active = 1;
