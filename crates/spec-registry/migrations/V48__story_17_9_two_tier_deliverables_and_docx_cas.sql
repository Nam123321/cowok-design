-- V48__story_17_9_two_tier_deliverables_and_docx_cas.sql
-- Story 17.9: 2-Tier Deliverable Capsules, Per-Capsule Specs, 3-Tier Pattern Library,
-- PresentationDeck 1:1:1 Blueprint binding, and .docx CAS support.
-- Runs safely under PRAGMA foreign_keys = OFF (12-Step table rebuild pattern matching V44/V47).

-- 1. Rebuild cas_blobs cleanly to allow 'docx' alongside existing V44/V47 extensions
CREATE TABLE "cas_blobs_v48_new" (
    sha256 TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    mime_type TEXT NOT NULL,
    file_ext TEXT NOT NULL CHECK (file_ext IN ('csv','tsv','xlsx','docx','fig','pdf','png','svg','txt','md')),
    storage_relpath TEXT NOT NULL,
    ref_count INTEGER NOT NULL DEFAULT 1 CHECK (ref_count >= 0),
    gc_lease_until BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);

INSERT INTO "cas_blobs_v48_new" (
    "sha256",
    "tenant_id",
    "byte_size",
    "mime_type",
    "file_ext",
    "storage_relpath",
    "ref_count",
    "gc_lease_until",
    "created_at"
)
SELECT
    "sha256",
    "tenant_id",
    "byte_size",
    "mime_type",
    "file_ext",
    "storage_relpath",
    "ref_count",
    "gc_lease_until",
    "created_at"
FROM "cas_blobs";

DROP TABLE "cas_blobs";
ALTER TABLE "cas_blobs_v48_new" RENAME TO "cas_blobs";
CREATE INDEX IF NOT EXISTS idx_cas_blobs_gc ON cas_blobs (gc_lease_until, ref_count);

-- 2. Per-Deliverable Capsule Registry (apps / websites / decks)
CREATE TABLE IF NOT EXISTS deliverable_capsules (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('app', 'website', 'deck')),
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    html_relpath TEXT NOT NULL,
    blueprint_relpath TEXT NOT NULL,
    artifact_manifest_relpath TEXT NOT NULL,
    deck_id TEXT NULL,
    session_id TEXT NULL,
    source_attachment_ids_json TEXT NOT NULL DEFAULT '[]',
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE (tenant_id, project_id, kind, slug)
);
CREATE INDEX IF NOT EXISTS idx_deliverable_capsules_proj
    ON deliverable_capsules (tenant_id, project_id, kind, updated_at DESC);

-- 3. Per-Deliverable Tier-2 Living Spec Documents (independent OCC per capsule)
CREATE TABLE IF NOT EXISTS deliverable_spec_documents (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    capsule_id TEXT NOT NULL REFERENCES deliverable_capsules(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    spec_key TEXT NOT NULL CHECK (spec_key IN ('BLUEPRINT.md','SURFACE_SPECS.md','DATA_CONTRACT.md','CRAFT_AND_INTERACTION.md','QA_AND_BINDING.md')),
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1),
    content_sha256 TEXT NOT NULL,
    content_markdown TEXT NOT NULL DEFAULT '',
    updated_at BIGINT NOT NULL,
    UNIQUE (tenant_id, capsule_id, spec_key)
);
CREATE INDEX IF NOT EXISTS idx_deliverable_specs_capsule
    ON deliverable_spec_documents (tenant_id, capsule_id, spec_key);

-- 4. Additive binding columns on presentation_decks for 1:1:1 Blueprint <-> HTML <-> Deck link
ALTER TABLE presentation_decks ADD COLUMN capsule_id TEXT NULL;
ALTER TABLE presentation_decks ADD COLUMN blueprint_spec_rev BIGINT NULL DEFAULT 1;
ALTER TABLE presentation_decks ADD COLUMN source_attachment_ids_json TEXT NOT NULL DEFAULT '[]';
CREATE UNIQUE INDEX IF NOT EXISTS idx_presentation_decks_capsule_unique
    ON presentation_decks (capsule_id) WHERE capsule_id IS NOT NULL;

-- 5. 3-Tier UX Pattern / FX Reference vs Promoted Registry (Zero Auto-Promote)
CREATE TABLE IF NOT EXISTS project_pattern_entries (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL,
    source_capsule_id TEXT NULL REFERENCES deliverable_capsules(id) ON DELETE SET NULL,
    pattern_slug TEXT NOT NULL,
    title TEXT NOT NULL,
    kind_category TEXT NOT NULL CHECK (kind_category IN ('ux_pattern','component','fx_recipe','layout_grammar')),
    enforcement TEXT NOT NULL CHECK (enforcement IN ('reference','promoted')),
    scope_type TEXT NOT NULL CHECK (scope_type IN ('capsule','kind','project')),
    applies_to_json TEXT NOT NULL DEFAULT '["all"]',
    spec_excerpt TEXT NOT NULL DEFAULT '',
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    UNIQUE (tenant_id, project_id, pattern_slug)
);
CREATE INDEX IF NOT EXISTS idx_project_pattern_entries_proj
    ON project_pattern_entries (tenant_id, project_id, enforcement, scope_type);
