// @story 05.4, 05.5, 11.1
//! Deterministic 2-Level Compound Sugiyama + Satellite Modals DAG layout engine
//! and DAG↔Sketch HTML Parity Auditor for `cowok_userflow_graph` and `cowok_screen_studio`.

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

const START_X: f64 = 60.0;
const START_Y: f64 = 80.0;
const COL_GAP: f64 = 380.0;
const ROW_GAP: f64 = 280.0;
const SATELLITE_DY: f64 = 260.0;
const SATELLITE_DX: f64 = 340.0;
const SECTION_GAP_Y: f64 = 170.0;
const AABB_WIDTH_PX: f64 = 280.0;
const AABB_HEIGHT_PX: f64 = 240.0;
const MIN_NODE_SEP_X: f64 = 220.0;
const MIN_NODE_SEP_Y: f64 = 150.0;
const MAX_SATELLITE_ROWS: usize = 8;
const MAX_SATELLITE_COLS: usize = 8;

#[derive(Debug, Clone)]
pub struct LayoutNodeInput {
    pub id: String,
    pub screen_key: String,
    pub portal_id: String,
    pub node_type: String,
    pub has_explicit_coords: bool,
    pub pos_x: f64,
    pub pos_y: f64,
}

#[derive(Debug, Clone)]
pub struct LayoutEdgeInput {
    pub source_id: String,
    pub target_id: String,
    pub flow_type: String,
}

fn feature_group_priority(portal_id: &str) -> u8 {
    let low = portal_id.trim().to_ascii_lowercase();
    if low.starts_with("setting")
        || low.contains("settings")
        || low.starts_with("config")
        || low.starts_with("admin")
        || low.starts_with("system")
        || low.starts_with("billing")
    {
        return 3;
    }
    if low.starts_with("brand")
        || low.contains("brand-")
        || low.contains("asset")
        || low.contains("vault")
        || low.contains("library")
        || low.contains("template")
    {
        return 2;
    }
    if low.starts_with("project")
        || low.starts_with("home")
        || low.starts_with("onboard")
        || low.starts_with("landing")
        || low.starts_with("auth")
        || low.starts_with("1-")
    {
        return 0;
    }
    1
}

/// Returns true when the existing graph coordinates are missing, flat-row collapsed across
/// multiple feature groups, or severely overlapping vertically in the same column.
pub fn should_apply_compound_layout(nodes: &[LayoutNodeInput]) -> bool {
    if nodes.is_empty() {
        return false;
    }
    if nodes.iter().any(|n| !n.has_explicit_coords) {
        return true;
    }
    let y_buckets: HashSet<i64> = nodes
        .iter()
        .map(|n| (n.pos_y / 24.0).round() as i64)
        .collect();
    let distinct_groups: HashSet<&str> = nodes.iter().map(|n| n.portal_id.as_str()).collect();
    if nodes.len() >= 4 && y_buckets.len() <= 1 && (distinct_groups.len() >= 2 || nodes.len() >= 6)
    {
        return true;
    }
    let mut overlap_pairs = 0usize;
    for i in 0..nodes.len() {
        for j in (i + 1)..nodes.len() {
            if (nodes[i].pos_x - nodes[j].pos_x).abs() < MIN_NODE_SEP_X
                && (nodes[i].pos_y - nodes[j].pos_y).abs() < MIN_NODE_SEP_Y
            {
                overlap_pairs += 1;
                if overlap_pairs >= 2 {
                    return true;
                }
            }
        }
    }
    false
}

fn collect_modal_transitive_pairs<'a>(
    primary_ids: &HashSet<&'a str>,
    modal_ids: &HashSet<&'a str>,
    edges: &'a [LayoutEdgeInput],
) -> Vec<(&'a str, &'a str)> {
    if modal_ids.is_empty() {
        return Vec::new();
    }
    let mut into_modal: HashMap<&'a str, Vec<&'a str>> = HashMap::new();
    let mut from_modal: HashMap<&'a str, Vec<&'a str>> = HashMap::new();
    for e in edges {
        if e.flow_type == "loopback" || e.flow_type == "fallback" || e.source_id == e.target_id {
            continue;
        }
        let s = e.source_id.as_str();
        let t = e.target_id.as_str();
        if primary_ids.contains(s) && modal_ids.contains(t) {
            into_modal.entry(t).or_default().push(s);
        } else if modal_ids.contains(s) && primary_ids.contains(t) {
            from_modal.entry(s).or_default().push(t);
        }
    }
    let mut seen: HashSet<(&'a str, &'a str)> = HashSet::new();
    let mut pairs: Vec<(&'a str, &'a str)> = Vec::new();
    for (mid, parents) in into_modal {
        if let Some(children) = from_modal.get(mid) {
            for &p in &parents {
                for &c in children {
                    if p != c && seen.insert((p, c)) {
                        pairs.push((p, c));
                    }
                }
            }
        }
    }
    pairs
}

fn topological_layers_for_group(
    screens: &[&LayoutNodeInput],
    edges: &[LayoutEdgeInput],
    group_modal_ids: &HashSet<&str>,
) -> HashMap<String, usize> {
    let ids: HashSet<&str> = screens.iter().map(|n| n.id.as_str()).collect();
    let mut in_deg: HashMap<String, usize> = screens.iter().map(|n| (n.id.clone(), 0)).collect();
    let mut adj: HashMap<String, Vec<String>> =
        screens.iter().map(|n| (n.id.clone(), Vec::new())).collect();
    let mut layer: HashMap<String, usize> = screens.iter().map(|n| (n.id.clone(), 0)).collect();
    let mut added_edges: HashSet<(&str, &str)> = HashSet::new();

    for e in edges {
        if e.flow_type == "loopback" || e.flow_type == "fallback" || e.source_id == e.target_id {
            continue;
        }
        let s = e.source_id.as_str();
        let t = e.target_id.as_str();
        if ids.contains(s) && ids.contains(t) && added_edges.insert((s, t)) {
            adj.entry(e.source_id.clone())
                .or_default()
                .push(e.target_id.clone());
            *in_deg.entry(e.target_id.clone()).or_insert(0) += 1;
        }
    }
    for (s, t) in collect_modal_transitive_pairs(&ids, group_modal_ids, edges) {
        if added_edges.insert((s, t)) {
            adj.entry(s.to_string()).or_default().push(t.to_string());
            *in_deg.entry(t.to_string()).or_insert(0) += 1;
        }
    }

    let mut queue: VecDeque<String> = VecDeque::new();
    let mut queued: HashSet<String> = HashSet::new();
    let mut visited: HashSet<String> = HashSet::new();
    for s in screens {
        if in_deg.get(&s.id).copied().unwrap_or(0) == 0 {
            queue.push_back(s.id.clone());
            queued.insert(s.id.clone());
        }
    }

    while visited.len() < screens.len() {
        if queue.is_empty() {
            if let Some(seed) = screens
                .iter()
                .filter(|s| !visited.contains(&s.id) && !queued.contains(&s.id))
                .min_by_key(|s| in_deg.get(&s.id).copied().unwrap_or(0))
            {
                queue.push_back(seed.id.clone());
                queued.insert(seed.id.clone());
            } else {
                break;
            }
        }
        let u = match queue.pop_front() {
            Some(id) => id,
            None => break,
        };
        queued.remove(&u);
        if !visited.insert(u.clone()) {
            continue;
        }
        let u_layer = layer.get(&u).copied().unwrap_or(0);
        if let Some(neighbors) = adj.get(&u) {
            for v in neighbors {
                if visited.contains(v) {
                    continue;
                }
                let entry = layer.entry(v.clone()).or_insert(0);
                if u_layer + 1 > *entry {
                    *entry = u_layer + 1;
                }
                let rem = in_deg.entry(v.clone()).or_insert(1);
                *rem = rem.saturating_sub(1);
                if *rem == 0 && !queued.contains(v) {
                    queue.push_back(v.clone());
                    queued.insert(v.clone());
                }
            }
        }
    }
    layer
}

fn overlaps_any_point(points: &[(f64, f64)], cx: f64, cy: f64) -> bool {
    points
        .iter()
        .any(|(px, py)| (px - cx).abs() < AABB_WIDTH_PX && (py - cy).abs() < AABB_HEIGHT_PX)
}

fn layout_single_group(
    group_nodes: &[&LayoutNodeInput],
    edges: &[LayoutEdgeInput],
    section_top_y: f64,
    global_placed: &HashMap<String, (f64, f64)>,
) -> (HashMap<String, (f64, f64)>, f64) {
    let mut out: HashMap<String, (f64, f64)> = HashMap::new();
    let (screens, modals): (Vec<&LayoutNodeInput>, Vec<&LayoutNodeInput>) = group_nodes
        .iter()
        .copied()
        .partition(|n| n.node_type != "modal");

    let primary: Vec<&LayoutNodeInput> = if screens.is_empty() {
        modals.clone()
    } else {
        screens
    };
    let group_modal_ids: HashSet<&str> = if screens_is_only_modals(group_nodes) {
        HashSet::new()
    } else {
        modals.iter().map(|m| m.id.as_str()).collect()
    };
    let layer_map = topological_layers_for_group(&primary, edges, &group_modal_ids);
    let max_col = layer_map.values().copied().max().unwrap_or(0);

    let orig_idx: HashMap<&str, usize> = primary
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id.as_str(), i))
        .collect();
    let mut preds: HashMap<&str, Vec<&str>> = HashMap::new();
    let primary_ids: HashSet<&str> = primary.iter().map(|n| n.id.as_str()).collect();
    for e in edges {
        if e.flow_type != "loopback"
            && e.flow_type != "fallback"
            && primary_ids.contains(e.source_id.as_str())
            && primary_ids.contains(e.target_id.as_str())
        {
            preds
                .entry(e.target_id.as_str())
                .or_default()
                .push(e.source_id.as_str());
        }
    }
    for (s, t) in collect_modal_transitive_pairs(&primary_ids, &group_modal_ids, edges) {
        preds.entry(t).or_default().push(s);
    }

    let mut cols: Vec<Vec<&LayoutNodeInput>> = vec![Vec::new(); max_col + 1];
    for n in &primary {
        let c = layer_map.get(&n.id).copied().unwrap_or(0);
        cols[c].push(n);
    }

    let mut row_of: HashMap<String, f64> = HashMap::new();
    let mut max_y = section_top_y;

    for (col_idx, col_nodes) in cols.iter_mut().enumerate() {
        if col_idx > 0 {
            col_nodes.sort_by(|a, b| {
                let score = |n: &LayoutNodeInput| -> f64 {
                    let ps = preds
                        .get(n.id.as_str())
                        .map(|v| v.as_slice())
                        .unwrap_or(&[]);
                    let vals: Vec<f64> =
                        ps.iter().filter_map(|p| row_of.get(*p).copied()).collect();
                    if vals.is_empty() {
                        *orig_idx.get(n.id.as_str()).unwrap_or(&0) as f64
                    } else {
                        vals.iter().sum::<f64>() / (vals.len() as f64)
                    }
                };
                score(a)
                    .partial_cmp(&score(b))
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
        }
        for (row_idx, n) in col_nodes.iter().enumerate() {
            let x = START_X + (col_idx as f64) * COL_GAP;
            let y = section_top_y + (row_idx as f64) * ROW_GAP;
            row_of.insert(n.id.clone(), row_idx as f64);
            out.insert(n.id.clone(), (x, y));
            if y > max_y {
                max_y = y;
            }
        }
    }

    if !screens_is_only_modals(group_nodes) {
        let mut occupied_pts: Vec<(f64, f64)> = global_placed
            .values()
            .copied()
            .chain(out.values().copied())
            .collect();
        let mut overflow_idx = 0usize;
        for m in &modals {
            let parent_pos = edges
                .iter()
                .filter(|e| e.target_id == m.id)
                .filter_map(|e| {
                    out.get(&e.source_id)
                        .or_else(|| global_placed.get(&e.source_id))
                        .copied()
                })
                .next()
                .unwrap_or((START_X, section_top_y));
            let mut chosen = None;
            'slot_search: for row in 0..(MAX_SATELLITE_ROWS + 64) {
                for col in 0..MAX_SATELLITE_COLS {
                    let cx = parent_pos.0 + (col as f64) * SATELLITE_DX;
                    let cy = parent_pos.1 + ((row + 1) as f64) * SATELLITE_DY;
                    if !overlaps_any_point(&occupied_pts, cx, cy) {
                        chosen = Some((cx, cy));
                        break 'slot_search;
                    }
                }
            }
            let chosen = chosen.unwrap_or_else(|| {
                let col = (overflow_idx % MAX_SATELLITE_COLS) as f64;
                let row = (MAX_SATELLITE_ROWS + 65 + (overflow_idx / MAX_SATELLITE_COLS)) as f64;
                overflow_idx += 1;
                (
                    parent_pos.0 + col * SATELLITE_DX,
                    parent_pos.1 + row * SATELLITE_DY,
                )
            });
            occupied_pts.push(chosen);
            out.insert(m.id.clone(), chosen);
            if chosen.1 > max_y {
                max_y = chosen.1;
            }
        }
    }

    (out, max_y)
}

fn screens_is_only_modals(group_nodes: &[&LayoutNodeInput]) -> bool {
    group_nodes.iter().all(|n| n.node_type == "modal")
}

/// Computes deterministic non-overlapping 2-Level Compound Sugiyama + Satellite Modal coordinates.
pub fn compute_compound_sugiyama_positions(
    nodes: &[LayoutNodeInput],
    edges: &[LayoutEdgeInput],
) -> HashMap<String, (f64, f64)> {
    let mut group_order: Vec<(String, u8, usize)> = Vec::new();
    let mut group_map: HashMap<String, Vec<&LayoutNodeInput>> = HashMap::new();

    for (idx, n) in nodes.iter().enumerate() {
        let key = if n.portal_id.trim().is_empty() {
            "default".to_string()
        } else {
            n.portal_id.trim().to_string()
        };
        if !group_map.contains_key(&key) {
            group_order.push((key.clone(), feature_group_priority(&key), idx));
        }
        group_map.entry(key).or_default().push(n);
    }

    group_order.sort_by_key(|(_, prio, first_idx)| (*prio, *first_idx));

    let mut placed: HashMap<String, (f64, f64)> = HashMap::with_capacity(nodes.len());
    let mut cursor_y = START_Y;

    for (group_key, _, _) in group_order {
        if let Some(group_nodes) = group_map.get(&group_key) {
            let (group_coords, max_y) = layout_single_group(group_nodes, edges, cursor_y, &placed);
            placed.extend(group_coords);
            cursor_y = max_y + ROW_GAP + SECTION_GAP_Y;
        }
    }

    placed
}

fn extract_attr_values(html: &str, attr_name: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let needle = format!("{attr_name}=").to_ascii_lowercase();
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut pos = 0usize;
    while pos < bytes.len() {
        while pos < html.len() && !html.is_char_boundary(pos) {
            pos += 1;
        }
        if pos >= lower.len() {
            break;
        }
        let Some(rel_idx) = lower[pos..].find(&needle) else {
            break;
        };
        let abs_idx = pos + rel_idx;
        let has_left_boundary = abs_idx == 0 || bytes[abs_idx - 1].is_ascii_whitespace();
        let val_start = abs_idx + needle.len();
        if !has_left_boundary {
            pos = val_start;
            continue;
        }
        if val_start >= html.len() || !html.is_char_boundary(val_start) {
            break;
        }
        let rest = &html[val_start..];
        let mut chars = rest.chars();
        if let Some(first_ch) = chars.next() {
            if first_ch == '"' || first_ch == '\'' {
                let inner = &rest[first_ch.len_utf8()..];
                if let Some(end_idx) = inner.find(first_ch) {
                    let val = inner[..end_idx].trim();
                    if !val.is_empty() {
                        out.insert(val.to_string());
                    }
                    pos = val_start + first_ch.len_utf8() + end_idx + first_ch.len_utf8();
                    continue;
                }
            } else {
                let end_idx = rest
                    .find(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
                    .unwrap_or(rest.len());
                let val = rest[..end_idx].trim();
                if !val.is_empty() {
                    out.insert(val.to_string());
                }
                pos = val_start + end_idx.max(first_ch.len_utf8());
                continue;
            }
            pos = val_start + first_ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

/// Audits `cowok_screen_studio` payloads against the project's stored 2D DAG nodes,
/// outgoing edges, and 4 UI states (`default`, `loading`, `empty`, `error`), scoped to `graph_id` when provided.
pub fn audit_screens_dag_parity(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    graph_id: Option<&str>,
    screens: &[(&str, &str)],
) -> Value {
    let resolved_gid: Option<String> = match graph_id {
        Some(gid) => Some(gid.to_string()),
        None => conn
            .query_row(
                "SELECT graph_id FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 ORDER BY rowid ASC LIMIT 1",
                params![tenant_id, project_id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten(),
    };
    let mut id_to_key: HashMap<String, String> = HashMap::new();
    let mut available_keys: BTreeSet<String> = BTreeSet::new();
    if let Some(ref gid) = resolved_gid {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, screen_key FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, project_id, gid], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (nid, skey) in rows.flatten() {
                    available_keys.insert(skey.clone());
                    id_to_key.insert(nid, skey);
                }
            }
        }
    }

    let mut outgoing_by_key: HashMap<String, BTreeSet<String>> = HashMap::new();
    if let Some(ref gid) = resolved_gid {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT source_node_id, target_node_id FROM flow_edges WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
        ) {
            if let Ok(rows) = stmt.query_map(params![tenant_id, project_id, gid], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (src_id, dst_id) in rows.flatten() {
                    if let (Some(sk), Some(dk)) = (id_to_key.get(&src_id), id_to_key.get(&dst_id)) {
                        outgoing_by_key.entry(sk.clone()).or_default().insert(dk.clone());
                    }
                }
            }
        }
    }

    let has_dag = !available_keys.is_empty();
    let mut unresolved_ids: Vec<String> = Vec::new();
    let mut hints: Vec<String> = Vec::new();
    let mut per_screen: Vec<Value> = Vec::with_capacity(screens.len());
    let mut all_passed = true;

    for (node_id, html) in screens {
        let exact_match = available_keys.contains(*node_id);
        if has_dag && !exact_match {
            unresolved_ids.push((*node_id).to_string());
        }

        let mut html_navs = extract_attr_values(html, "data-cowok-nav");
        html_navs.extend(extract_attr_values(html, "data-nav"));
        let dag_out = outgoing_by_key.get(*node_id).cloned().unwrap_or_default();

        let missing_ctas: Vec<String> = if exact_match {
            dag_out.difference(&html_navs).cloned().collect()
        } else {
            Vec::new()
        };
        let undocumented_jumps: Vec<String> = if has_dag && exact_match {
            html_navs.difference(&dag_out).cloned().collect()
        } else {
            Vec::new()
        };

        let panels: BTreeSet<String> = extract_attr_values(html, "data-cowok-tab-panel")
            .into_iter()
            .map(|s| s.to_ascii_lowercase())
            .collect();
        // Canvas toolbar coordinates default/loading/empty/error switching directly via
        // [data-cowok-tab-panel]; inline [data-cowok-tab] buttons are optional for legacy screens.
        let missing_states: Vec<String> = ["default", "loading", "empty", "error"]
            .iter()
            .filter(|st| !panels.contains(**st))
            .map(|st| (*st).to_string())
            .collect();

        let screen_passed = (!has_dag || exact_match)
            && missing_ctas.is_empty()
            && undocumented_jumps.is_empty()
            && missing_states.is_empty();
        if !screen_passed {
            all_passed = false;
            if has_dag && !exact_match {
                hints.push(format!(
                    "nodeId '{node_id}' does not match any DAG screenKey ({})",
                    available_keys
                        .iter()
                        .cloned()
                        .collect::<Vec<_>>()
                        .join(", ")
                ));
            }
            if !missing_ctas.is_empty() {
                hints.push(format!(
                    "Screen '{node_id}' is missing data-cowok-nav CTAs for DAG outgoing targets: [{}]",
                    missing_ctas.join(", ")
                ));
            }
            if !undocumented_jumps.is_empty() {
                hints.push(format!(
                    "Screen '{node_id}' has undocumented data-cowok-nav jumps not in DAG outgoing edges: [{}]",
                    undocumented_jumps.join(", ")
                ));
            }
            if !missing_states.is_empty() {
                hints.push(format!(
                    "Screen '{node_id}' is missing required [data-cowok-tab-panel] states: [{}] (do NOT render visible inline Default/Loading/Empty/Error button strips; the Canvas toolbar coordinates state switching)",
                    missing_states.join(", ")
                ));
            }
        }

        per_screen.push(json!({
            "screenId": node_id,
            "exactDagMatch": exact_match,
            "missingDagCtaTargets": missing_ctas,
            "undocumentedNavTargets": undocumented_jumps,
            "missingStates": missing_states,
            "parityPassed": screen_passed,
        }));
    }

    let available_vec: Vec<String> = available_keys.into_iter().collect();
    json!({
        "allPassed": all_passed,
        "hasDagNodes": has_dag,
        "unresolvedScreenIds": unresolved_ids,
        "availableDagScreenKeys": available_vec,
        "perScreen": per_screen,
        "selfHealHint": if hints.is_empty() { Value::Null } else { Value::String(hints.join("; ")) },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_node(
        id: &str,
        group: &str,
        node_type: &str,
        pos_x: f64,
        pos_y: f64,
        explicit: bool,
    ) -> LayoutNodeInput {
        LayoutNodeInput {
            id: id.to_string(),
            screen_key: id.to_string(),
            portal_id: group.to_string(),
            node_type: node_type.to_string(),
            has_explicit_coords: explicit,
            pos_x,
            pos_y,
        }
    }

    #[test]
    fn compound_layout_separates_groups_and_places_modals_beneath_parents() {
        let nodes = vec![
            mk_node("settings-keys", "settings", "screen", 3200.0, 80.0, true),
            mk_node("projects-hub", "projects-hub", "screen", 0.0, 80.0, true),
            mk_node("new-proj-modal", "projects-hub", "modal", 320.0, 80.0, true),
            mk_node("studio", "studio-workspace", "screen", 640.0, 80.0, true),
            mk_node(
                "rubric-modal",
                "studio-workspace",
                "modal",
                960.0,
                80.0,
                true,
            ),
            mk_node("animatic", "studio-workspace", "screen", 1280.0, 80.0, true),
            mk_node("brand", "brand-assets", "screen", 1600.0, 80.0, true),
        ];
        assert!(should_apply_compound_layout(&nodes));

        let edges = vec![
            LayoutEdgeInput {
                source_id: "projects-hub".into(),
                target_id: "new-proj-modal".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "studio".into(),
                target_id: "rubric-modal".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "studio".into(),
                target_id: "animatic".into(),
                flow_type: "main".into(),
            },
        ];
        let pos = compute_compound_sugiyama_positions(&nodes, &edges);
        // Entry first -> Studio -> Brand -> Settings last
        assert!(pos["projects-hub"].1 < pos["studio"].1);
        assert!(pos["studio"].1 < pos["brand"].1);
        assert!(pos["brand"].1 < pos["settings-keys"].1);
        // Modals placed strictly beneath their parent screens
        assert_eq!(pos["new-proj-modal"].0, pos["projects-hub"].0);
        assert!(pos["new-proj-modal"].1 > pos["projects-hub"].1);
        assert_eq!(pos["rubric-modal"].0, pos["studio"].0);
        assert!(pos["rubric-modal"].1 > pos["studio"].1);
        // Settings separated vertically by >= SECTION_GAP_Y
        assert!(pos["settings-keys"].1 - pos["brand"].1 >= SECTION_GAP_Y);
    }

    #[test]
    fn parity_auditor_detects_exact_match_and_drift() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "CREATE TABLE flow_nodes (id TEXT, graph_id TEXT, tenant_id TEXT, project_id TEXT, screen_key TEXT);
             CREATE TABLE flow_edges (graph_id TEXT, tenant_id TEXT, project_id TEXT, source_node_id TEXT, target_node_id TEXT);
             INSERT INTO flow_nodes VALUES ('n1', 'g1', 't1', 'p1', 'studio-workspace');
             INSERT INTO flow_nodes VALUES ('n2', 'g1', 't1', 'p1', 'animatic-preview');
             INSERT INTO flow_nodes VALUES ('n3', 'g2', 't1', 'p1', 'studio-workspace');
             INSERT INTO flow_nodes VALUES ('n4', 'g2', 't1', 'p1', 'admin-audit');
             INSERT INTO flow_edges VALUES ('g1', 't1', 'p1', 'n1', 'n2');
             INSERT INTO flow_edges VALUES ('g2', 't1', 'p1', 'n3', 'n4');",
        )
        .expect("seed");

        let good_html = r#"<button data-cowok-nav="animatic-preview">Go</button>
          <button data-cowok-tab="default"></button><button data-cowok-tab="loading"></button>
          <button data-cowok-tab="empty"></button><button data-cowok-tab="error"></button>
          <div data-cowok-tab-panel="default"></div><div data-cowok-tab-panel="loading"></div>
          <div data-cowok-tab-panel="empty"></div><div data-cowok-tab-panel="error"></div>"#;
        let ok = audit_screens_dag_parity(
            &conn,
            "t1",
            "p1",
            Some("g1"),
            &[("studio-workspace", good_html)],
        );
        assert_eq!(ok["allPassed"], json!(true));

        let panel_only_html = r#"<button data-cowok-nav="animatic-preview">Go</button>
          <div data-cowok-tab-panel="default"></div><div data-cowok-tab-panel="loading" hidden></div>
          <div data-cowok-tab-panel="empty" hidden></div><div data-cowok-tab-panel="error" hidden></div>"#;
        let ok_panel_only = audit_screens_dag_parity(
            &conn,
            "t1",
            "p1",
            Some("g1"),
            &[("studio-workspace", panel_only_html)],
        );
        assert_eq!(ok_panel_only["allPassed"], json!(true));

        let bad_html = r#"<button data-cowok-nav="wrong-target">Go</button>"#;
        let drift = audit_screens_dag_parity(
            &conn,
            "t1",
            "p1",
            Some("g1"),
            &[("studio-workbench", bad_html)],
        );
        assert_eq!(drift["allPassed"], json!(false));
        assert_eq!(drift["unresolvedScreenIds"], json!(["studio-workbench"]));
        assert!(drift["selfHealHint"].as_str().is_some());

        // Scoped to g2 must expect admin-audit, not g1's animatic-preview
        let cross_portal = audit_screens_dag_parity(
            &conn,
            "t1",
            "p1",
            Some("g2"),
            &[("studio-workspace", good_html)],
        );
        assert_eq!(cross_portal["allPassed"], json!(false));
    }

    #[test]
    fn extract_attr_values_handles_unquoted_utf8_and_word_boundaries() {
        let html =
            r#"<button x-data-nav="ignored" data-cowok-nav=Đăng data-nav='Tiếp'>OK</button>"#;
        let cowok_navs = extract_attr_values(html, "data-cowok-nav");
        assert!(cowok_navs.contains("Đăng"));
        let short_navs = extract_attr_values(html, "data-nav");
        assert!(!short_navs.contains("ignored"));
        assert!(short_navs.contains("Tiếp"));
    }

    #[test]
    fn compound_layout_separates_multi_row_and_many_modals_without_aabb_overlap() {
        let mut nodes = vec![
            mk_node("p0", "core", "screen", 0.0, 0.0, false),
            mk_node("p1", "core", "screen", 0.0, 0.0, false),
            mk_node("p2", "core", "screen", 0.0, 0.0, false),
        ];
        let mut edges = vec![
            LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: "p1".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: "p2".into(),
                flow_type: "main".into(),
            },
        ];
        for i in 0..15 {
            let mid = format!("modal-{i}");
            nodes.push(mk_node(&mid, "core", "modal", 0.0, 0.0, false));
            edges.push(LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: mid,
                flow_type: "main".into(),
            });
        }
        let pos = compute_compound_sugiyama_positions(&nodes, &edges);
        let pts: Vec<(f64, f64)> = pos.values().copied().collect();
        for i in 0..pts.len() {
            for j in (i + 1)..pts.len() {
                let dx = (pts[i].0 - pts[j].0).abs();
                let dy = (pts[i].1 - pts[j].1).abs();
                assert!(
                    dx >= 220.0 || dy >= 140.0,
                    "AABB overlap between {:?} and {:?}",
                    pts[i],
                    pts[j]
                );
            }
        }
    }

    #[test]
    fn compound_layout_cross_group_modal_never_collides_with_global_placed() {
        let nodes = vec![
            mk_node("p0", "projects-hub", "screen", 0.0, 0.0, false),
            mk_node("m-hub", "projects-hub", "modal", 0.0, 0.0, false),
            mk_node("p1", "studio-workspace", "screen", 0.0, 0.0, false),
            mk_node("m-cross", "studio-workspace", "modal", 0.0, 0.0, false),
        ];
        let edges = vec![
            LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: "m-hub".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: "m-cross".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "p0".into(),
                target_id: "p1".into(),
                flow_type: "main".into(),
            },
        ];
        let pos = compute_compound_sugiyama_positions(&nodes, &edges);
        let pts: Vec<(f64, f64)> = pos.values().copied().collect();
        assert_eq!(pts.len(), 4);
        for i in 0..pts.len() {
            for j in (i + 1)..pts.len() {
                let dx = (pts[i].0 - pts[j].0).abs();
                let dy = (pts[i].1 - pts[j].1).abs();
                assert!(
                    dx >= 220.0 || dy >= 140.0,
                    "Cross-group modal AABB overlap between {:?} and {:?}",
                    pts[i],
                    pts[j]
                );
            }
        }
    }

    #[test]
    fn modal_transitive_precedence_layers_screen_right_not_underneath() {
        let nodes = vec![
            mk_node(
                "studio-workbench",
                "3-studio-workspace",
                "screen",
                0.0,
                0.0,
                false,
            ),
            mk_node(
                "modal-picture-lock",
                "3-studio-workspace",
                "modal",
                0.0,
                0.0,
                false,
            ),
            mk_node(
                "render-export",
                "3-studio-workspace",
                "screen",
                0.0,
                0.0,
                false,
            ),
        ];
        let edges = vec![
            LayoutEdgeInput {
                source_id: "studio-workbench".into(),
                target_id: "modal-picture-lock".into(),
                flow_type: "main".into(),
            },
            LayoutEdgeInput {
                source_id: "modal-picture-lock".into(),
                target_id: "render-export".into(),
                flow_type: "main".into(),
            },
        ];
        let pos = compute_compound_sugiyama_positions(&nodes, &edges);
        assert!(
            pos["render-export"].0 > pos["studio-workbench"].0,
            "render-export should sit in column 1 to the right of studio-workbench, got {:?}",
            pos
        );
        assert_eq!(pos["render-export"].1, pos["studio-workbench"].1);
        assert!(pos["modal-picture-lock"].1 - pos["studio-workbench"].1 >= AABB_HEIGHT_PX);
        let pts: Vec<(f64, f64)> = pos.values().copied().collect();
        for i in 0..pts.len() {
            for j in (i + 1)..pts.len() {
                let dx = (pts[i].0 - pts[j].0).abs();
                let dy = (pts[i].1 - pts[j].1).abs();
                assert!(
                    dx >= AABB_WIDTH_PX || dy >= AABB_HEIGHT_PX,
                    "280x240 overlap: {:?} vs {:?}",
                    pts[i],
                    pts[j]
                );
            }
        }
    }
}
