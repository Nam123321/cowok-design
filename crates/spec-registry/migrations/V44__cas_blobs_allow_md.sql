-- V44__cas_blobs_allow_md.sql
-- Story M2-P0: Allow Markdown ('md') extension in cas_blobs.file_ext CHECK constraint
-- Rebuilds cas_blobs preserving all existing rows, FK dependents (cas_attachments, tenant_cas_blob_usage),
-- and indexes cleanly under PRAGMA foreign_keys = OFF.

CREATE TABLE cas_blobs_v44_new (
    sha256 TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    mime_type TEXT NOT NULL,
    file_ext TEXT NOT NULL CHECK (file_ext IN ('csv','tsv','xlsx','fig','pdf','png','svg','txt','md')),
    storage_relpath TEXT NOT NULL,
    ref_count INTEGER NOT NULL DEFAULT 1 CHECK (ref_count >= 0),
    gc_lease_until BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);

INSERT INTO cas_blobs_v44_new (
    sha256,
    tenant_id,
    byte_size,
    mime_type,
    file_ext,
    storage_relpath,
    ref_count,
    gc_lease_until,
    created_at
)
SELECT
    sha256,
    tenant_id,
    byte_size,
    mime_type,
    file_ext,
    storage_relpath,
    ref_count,
    gc_lease_until,
    created_at
FROM cas_blobs;

DROP TABLE cas_blobs;
ALTER TABLE cas_blobs_v44_new RENAME TO cas_blobs;

CREATE INDEX IF NOT EXISTS idx_cas_blobs_gc ON cas_blobs (gc_lease_until, ref_count);
