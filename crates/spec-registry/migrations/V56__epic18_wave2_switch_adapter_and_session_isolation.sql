-- Story 18.2 (Epic 18 Wave 2): V56 Switch Adapter, Session/Portal Isolation & Spec SSOT
-- Adds session scoping to screen_artifact_patches and opaque provider thinking/signature block storage to session_turns.

ALTER TABLE screen_artifact_patches ADD COLUMN session_id TEXT;

CREATE INDEX IF NOT EXISTS idx_screen_artifact_patches_session_screen
    ON screen_artifact_patches(tenant_id, project_id, session_id, screen_id, ast_revision DESC);

ALTER TABLE session_turns ADD COLUMN provider_opaque_blocks_json TEXT NOT NULL DEFAULT '[]';
