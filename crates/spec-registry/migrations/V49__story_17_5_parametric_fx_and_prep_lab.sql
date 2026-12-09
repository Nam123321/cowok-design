-- V49__story_17_5_parametric_fx_and_prep_lab.sql
-- Story 17.5: Scene Choreography Timelines (M0..M5 + deterministic seek hooks)
-- and Asset & FX Prep Lab Assets (open prep_mode slug + producer_kind + focal anchor).

-- 1. Scene Choreography Timelines
CREATE TABLE IF NOT EXISTS scene_choreography_timelines (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    capsule_id TEXT NULL,
    surface TEXT NOT NULL CHECK (surface IN ('website', 'app', 'fe-app', 'deck', 'slide-deck')),
    screen_key TEXT NOT NULL,
    timeline_json TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 1000 CHECK (duration_ms >= 0),
    seek_checkpoints_json TEXT NOT NULL DEFAULT '[0.0,0.5,1.0]',
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (tenant_id, project_id, surface, screen_key)
);

CREATE INDEX IF NOT EXISTS idx_scene_choreography_timelines_capsule
    ON scene_choreography_timelines (tenant_id, project_id, capsule_id);

-- 2. Prep Lab Assets (open prep_mode slug validated in Rust/Zod; open to Agent CLI/custom scripts)
CREATE TABLE IF NOT EXISTS prep_lab_assets (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    capsule_id TEXT NULL,
    prep_mode TEXT NOT NULL,
    producer_kind TEXT NOT NULL DEFAULT 'builtin_prep_lab' CHECK (producer_kind IN ('builtin_prep_lab', 'de_prep_media_cli', 'agent_custom_script', 'user_upload')),
    source_sha256 TEXT NOT NULL,
    output_sha256 TEXT NOT NULL,
    output_relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    width_px INTEGER NOT NULL CHECK (width_px > 0),
    height_px INTEGER NOT NULL CHECK (height_px > 0),
    byte_size INTEGER NOT NULL CHECK (byte_size > 0),
    focal_anchor_json TEXT NULL,
    params_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prep_lab_assets_mode
    ON prep_lab_assets (tenant_id, project_id, prep_mode);

CREATE INDEX IF NOT EXISTS idx_prep_lab_assets_sha
    ON prep_lab_assets (tenant_id, project_id, output_sha256);
