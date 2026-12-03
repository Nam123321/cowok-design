-- V42__story_17_2_composable_fx_and_material_vaults.sql
-- Story 17.2: 4-Scope Material Vaults (ProjectCustomMaterial & UserGlobalMaterial)
-- CURRENT_SCHEMA_VERSION >= 42

CREATE TABLE IF NOT EXISTS project_custom_materials (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    project_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    plain_description TEXT NOT NULL,
    prompt_term TEXT NOT NULL,
    material_kind TEXT NOT NULL CHECK (material_kind IN ('fx_single', 'fx_combo', 'icon_svg', 'chart_preset', 'table_preset', 'quick_variation')),
    fx_channel TEXT NOT NULL CHECK (fx_channel IN ('entrance', 'hover', 'ambient_particles_3d', 'border_glow', 'data_interactive', 'combo')),
    allowed_contexts_json TEXT NOT NULL DEFAULT '[]',
    payload_json TEXT NOT NULL,
    source_ff_id TEXT,
    created_by TEXT NOT NULL DEFAULT 'human',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE(tenant_id, project_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_project_custom_materials_lookup
    ON project_custom_materials(tenant_id, project_id, material_kind);

CREATE TABLE IF NOT EXISTS user_global_materials (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    owner_user_id TEXT NOT NULL DEFAULT 'local-user',
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    plain_description TEXT NOT NULL,
    prompt_term TEXT NOT NULL,
    material_kind TEXT NOT NULL CHECK (material_kind IN ('fx_single', 'fx_combo', 'icon_svg', 'chart_preset', 'table_preset', 'quick_variation')),
    fx_channel TEXT NOT NULL CHECK (fx_channel IN ('entrance', 'hover', 'ambient_particles_3d', 'border_glow', 'data_interactive', 'combo')),
    allowed_contexts_json TEXT NOT NULL DEFAULT '[]',
    payload_json TEXT NOT NULL,
    source_project_id TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE(tenant_id, owner_user_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_user_global_materials_owner
    ON user_global_materials(tenant_id, owner_user_id, material_kind);
