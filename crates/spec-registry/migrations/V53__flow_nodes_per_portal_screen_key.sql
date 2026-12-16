-- V53__flow_nodes_per_portal_screen_key.sql
-- Story 05.5 Multi-Portal Opt 1: Allow identical `screen_key` across distinct portals (`graph_id`)
-- within the same project by dropping `UNIQUE(project_id, screen_key)` while keeping
-- `UNIQUE(graph_id, screen_key)` and `UNIQUE(id, tenant_id, project_id)`.

CREATE TABLE flow_nodes_v53 (
    id TEXT PRIMARY KEY NOT NULL,
    graph_id TEXT NOT NULL REFERENCES flow_graphs(id) ON DELETE CASCADE,
    tenant_id TEXT NOT NULL DEFAULT 'local-default',
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    portal_id TEXT NOT NULL DEFAULT 'default',
    screen_key TEXT NOT NULL,
    title TEXT NOT NULL,
    node_type TEXT NOT NULL DEFAULT 'screen' CHECK (node_type IN ('screen', 'modal', 'condition', 'action')),
    route_path TEXT NOT NULL DEFAULT '/',
    component_entry_path TEXT NOT NULL DEFAULT '',
    fixture_ref TEXT NOT NULL DEFAULT 'Default',
    fixture_json TEXT NOT NULL DEFAULT '{}',
    note TEXT NOT NULL DEFAULT '',
    viewport_preset TEXT NOT NULL DEFAULT 'desktop-1440',
    pos_x REAL NOT NULL DEFAULT 0.0,
    pos_y REAL NOT NULL DEFAULT 0.0,
    version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
    layout_version INTEGER NOT NULL DEFAULT 1 CHECK(layout_version >= 1),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    portal_group TEXT,
    shared_app_shell_id TEXT,
    mini_skeleton_html TEXT,
    cta_pills_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 1,
    UNIQUE(graph_id, screen_key),
    UNIQUE(id, tenant_id, project_id)
);

INSERT INTO flow_nodes_v53 (
    id, graph_id, tenant_id, project_id, portal_id, screen_key, title, node_type,
    route_path, component_entry_path, fixture_ref, fixture_json, note, viewport_preset,
    pos_x, pos_y, version, layout_version, created_at, updated_at,
    portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision
)
SELECT
    id, graph_id, tenant_id, project_id, portal_id, screen_key, title, node_type,
    route_path, component_entry_path, fixture_ref, fixture_json, note, viewport_preset,
    pos_x, pos_y, version, layout_version, created_at, updated_at,
    portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision
FROM flow_nodes;

-- Drop directly (never RENAME old -> old_bak so child FKs remain bound to flow_nodes(id))
DROP TABLE flow_nodes;
ALTER TABLE flow_nodes_v53 RENAME TO flow_nodes;

CREATE INDEX IF NOT EXISTS idx_flow_nodes_tenant_project ON flow_nodes(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_flow_nodes_graph ON flow_nodes(graph_id);
CREATE INDEX IF NOT EXISTS flow_nodes_project_id_idx ON flow_nodes(project_id);
