-- V43__story_17_3_brand_asset_matrix_and_compiled_spec_rules.sql
-- Story 17.3: Multi-Mode Brand Asset Matrix, Spec-Compiled Dynamic Constraints (R31..R36) & User Design Exception Waivers
-- CURRENT_SCHEMA_VERSION = 43, DAEMON_MIN_SCHEMA_VERSION = 43, total 111 SQLite WAL tables.

CREATE TABLE IF NOT EXISTS project_brand_assets (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    project_id TEXT NOT NULL,
    asset_slot TEXT NOT NULL,
    display_mode_id TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size BIGINT NOT NULL,
    sha256_hex TEXT NOT NULL,
    provenance_status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (provenance_status IN ('CONFIRMED', 'INFERRED', 'MISSING')),
    constraints_json TEXT NOT NULL DEFAULT '{}',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE(tenant_id, project_id, asset_slot, display_mode_id)
);

CREATE INDEX IF NOT EXISTS idx_project_brand_assets_mode
    ON project_brand_assets(tenant_id, project_id, display_mode_id);

CREATE TABLE IF NOT EXISTS compiled_spec_constraints (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    project_id TEXT NOT NULL,
    rule_code TEXT NOT NULL CHECK (rule_code IN ('R31', 'R32', 'R33', 'R34', 'R35', 'R36')),
    source_spec_key TEXT NOT NULL,
    source_spec_sha256 TEXT NOT NULL,
    provenance_status TEXT NOT NULL CHECK (provenance_status IN ('CONFIRMED', 'INFERRED', 'MISSING')),
    effective_severity TEXT NOT NULL CHECK (effective_severity IN ('BLOCKER', 'WARN', 'INFO')),
    compiled_contract_json TEXT NOT NULL,
    compiled_at BIGINT NOT NULL,
    UNIQUE(tenant_id, project_id, rule_code)
);

CREATE TABLE IF NOT EXISTS design_exception_waivers (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    project_id TEXT NOT NULL,
    screen_id TEXT NOT NULL,
    element_ff_id TEXT NOT NULL,
    exempted_rule_codes_json TEXT NOT NULL,
    conflict_summary TEXT NOT NULL,
    user_note TEXT NOT NULL DEFAULT '',
    patch_sha256 TEXT NOT NULL,
    snapshot_id TEXT,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED_BY_REVERT', 'SUPERSEDED')),
    created_by TEXT NOT NULL DEFAULT 'human',
    created_at BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_design_exception_waivers_active
    ON design_exception_waivers(tenant_id, project_id, screen_id, element_ff_id, patch_sha256)
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_design_exception_waivers_lookup
    ON design_exception_waivers(tenant_id, project_id, screen_id, status);
