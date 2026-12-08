-- V50__epic_17_support_tickets_tenant_isolation.sql
-- Add tenant_id isolation column and (tenant_id, created_at DESC) index on local_support_tickets.

ALTER TABLE local_support_tickets ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'local-default';

CREATE INDEX IF NOT EXISTS idx_local_support_tickets_tenant_created
    ON local_support_tickets(tenant_id, created_at DESC);
