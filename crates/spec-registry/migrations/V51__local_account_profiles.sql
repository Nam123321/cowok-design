-- V51__local_account_profiles.sql
-- Tenant-scoped persistent workspace account & first-run sign-in state (zero hardcoded dummy accounts).
CREATE TABLE IF NOT EXISTS local_account_profiles (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    workspace_role TEXT NOT NULL DEFAULT 'owner',
    signed_in INTEGER NOT NULL DEFAULT 1 CHECK (signed_in IN (0, 1)),
    auth_provider TEXT NOT NULL DEFAULT 'local_email',
    last_signed_in_at BIGINT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE(tenant_id, email)
);

CREATE INDEX IF NOT EXISTS idx_local_account_profiles_tenant_signed_in
    ON local_account_profiles(tenant_id, signed_in DESC, updated_at DESC);
