-- V54__session_scoped_canvas_and_tabs.sql
-- Scope canvas tabs (`session_canvas_tabs`) and 2D Flow DAG graphs (`flow_graphs.session_id`)
-- per conversation (`session_id`) while preserving existing single-session/legacy projects seamlessly.

CREATE TABLE IF NOT EXISTS session_canvas_tabs (
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    session_id TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    tabs_json TEXT NOT NULL DEFAULT '[]',
    active_tab_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_session_canvas_tabs_project
    ON session_canvas_tabs (tenant_id, project_id);

-- 12-Step Safe Table Rebuild for flow_graphs (PRAGMA foreign_keys = OFF managed by pool.rs)
CREATE TABLE flow_graphs_v54 (
    id TEXT PRIMARY KEY NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL DEFAULT '',
    portal_key TEXT NOT NULL DEFAULT 'default',
    title TEXT NOT NULL DEFAULT 'Default Flow',
    version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
    layout_version INTEGER NOT NULL DEFAULT 1 CHECK(layout_version >= 1),
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at BIGINT NOT NULL,
    UNIQUE(project_id, session_id, portal_key),
    UNIQUE(id, tenant_id, project_id)
);

INSERT INTO flow_graphs_v54 (
    id, tenant_id, project_id, session_id, portal_key, title, version, layout_version, revision, updated_at
)
SELECT
    id,
    tenant_id,
    project_id,
    '',
    portal_key,
    title,
    version,
    layout_version,
    COALESCE(revision, 1),
    updated_at
FROM flow_graphs;

-- Drop directly (never RENAME old -> old_bak so child FKs remain bound to flow_graphs(id))
DROP TABLE flow_graphs;
ALTER TABLE flow_graphs_v54 RENAME TO flow_graphs;

CREATE INDEX IF NOT EXISTS idx_flow_graphs_tenant_project ON flow_graphs(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS flow_graphs_project_id_idx ON flow_graphs(project_id);
CREATE INDEX IF NOT EXISTS idx_flow_graphs_project_session ON flow_graphs(tenant_id, project_id, session_id);

-- Deterministic zero-loss legacy backfill:
-- Assign legacy project graphs to the most recently active conversation that has chat messages
-- in the project, leaving brand-new conversations (with 0 messages) clean.
UPDATE flow_graphs
SET session_id = COALESCE(
    (
        SELECT cs.id
        FROM chat_sessions cs
        JOIN chat_messages cm ON cm.session_id = cs.id
        WHERE cs.project_id = flow_graphs.project_id
          AND cs.tenant_id = flow_graphs.tenant_id
        GROUP BY cs.id
        ORDER BY CASE WHEN cs.archived_at IS NULL THEN 0 ELSE 1 END,
                 MAX(cm.created_at) DESC,
                 cs.updated_at DESC
        LIMIT 1
    ),
    ''
)
WHERE session_id = '';

INSERT OR IGNORE INTO session_canvas_tabs (
    tenant_id, session_id, project_id, tabs_json, active_tab_id, revision, updated_at
)
SELECT
    pct.tenant_id,
    (
        SELECT cs.id
        FROM chat_sessions cs
        JOIN chat_messages cm ON cm.session_id = cs.id
        WHERE cs.project_id = pct.project_id
          AND cs.tenant_id = pct.tenant_id
        GROUP BY cs.id
        ORDER BY CASE WHEN cs.archived_at IS NULL THEN 0 ELSE 1 END,
                 MAX(cm.created_at) DESC,
                 cs.updated_at DESC
        LIMIT 1
    ),
    pct.project_id,
    pct.tabs_json,
    pct.active_tab_id,
    pct.revision,
    pct.updated_at
FROM project_canvas_tabs pct
WHERE EXISTS (
    SELECT 1
    FROM chat_sessions cs
    JOIN chat_messages cm ON cm.session_id = cs.id
    WHERE cs.project_id = pct.project_id
      AND cs.tenant_id = pct.tenant_id
);
