// @story 18.4
// @implements R-SQLITE-NO-RUNTIME-DDL (ADR-091) — Ratcheted structural guard preventing new runtime DDL outside versioned migrations
use std::fs;
use std::path::{Path, PathBuf};

/// Pre-existing files allowed to contain production DDL until migrated into `V*__*.sql`.
/// Tighten this list whenever a legacy shim is removed (enforced by `allowlist_entries_exist_no_stale_ratchet`).
const LEGACY_DDL_ALLOWLIST: &[&str] = &[
    "crates/spec-registry/src/pool.rs",
    "crates/spec-registry/src/fts5_rag.rs",
    "crates/context-compiler/src/profile_adapter.rs",
    "crates/rea-bridge/src/catalog.rs",
    "crates/rea-bridge/src/store.rs",
    "crates/harness-daemon/src/support_edge.rs",
    "crates/harness-daemon/src/routes/distribution_ops.rs",
    "crates/harness-daemon/src/routes/harness_telemetry.rs",
    "crates/harness-daemon/src/routes/legacy_sessions.rs",
    "crates/harness-daemon/src/routes/split_export.rs",
    "crates/harness-daemon/src/routes/visual_qc.rs",
];

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn collect_crate_src_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_crate_src_rs_files(&path, out);
        } else if path.extension().and_then(|s| s.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

fn normalize_ws_upper(line: &str) -> String {
    line.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_uppercase()
}

fn find_first_prod_ddl(content: &str) -> Option<(usize, String)> {
    for (idx, raw_line) in content.lines().enumerate() {
        let trimmed = raw_line.trim_start();
        if trimmed.starts_with("#[cfg(test)]") {
            break;
        }
        if trimmed.starts_with("//") {
            continue;
        }
        let upper = normalize_ws_upper(trimmed);
        if upper.contains("CREATE TABLE")
            || upper.contains("CREATE VIRTUAL TABLE")
            || upper.contains("ALTER TABLE")
        {
            return Some((idx + 1, trimmed.chars().take(120).collect()));
        }
    }
    None
}

fn find_multi_line_prod_ddl(content: &str) -> Option<(usize, String)> {
    let mut prod_lines: Vec<(usize, &str)> = Vec::new();
    for (idx, raw_line) in content.lines().enumerate() {
        let trimmed = raw_line.trim_start();
        if trimmed.starts_with("#[cfg(test)]") {
            break;
        }
        if !trimmed.starts_with("//") {
            prod_lines.push((idx + 1, trimmed));
        }
    }
    if let Some(hit) = find_first_prod_ddl(content) {
        return Some(hit);
    }
    for win in prod_lines.windows(2) {
        let combined = normalize_ws_upper(&format!("{} {}", win[0].1, win[1].1));
        if combined.contains("CREATE TABLE")
            || combined.contains("CREATE VIRTUAL TABLE")
            || combined.contains("ALTER TABLE")
        {
            return Some((win[0].0, win[0].1.chars().take(120).collect()));
        }
    }
    None
}

#[test]
fn no_new_runtime_ddl_outside_migrations() {
    let root = repo_root();
    let crates_dir = root.join("crates");
    let mut rs_files = Vec::new();

    for entry in fs::read_dir(&crates_dir)
        .expect("read crates dir")
        .flatten()
    {
        let src_dir = entry.path().join("src");
        if src_dir.is_dir() {
            collect_crate_src_rs_files(&src_dir, &mut rs_files);
        }
    }
    rs_files.sort();

    let mut violations = Vec::new();
    for path in rs_files {
        let rel = path
            .strip_prefix(&root)
            .expect("relative path")
            .to_string_lossy()
            .replace('\\', "/");
        if LEGACY_DDL_ALLOWLIST.contains(&rel.as_str()) {
            continue;
        }
        let content = fs::read_to_string(&path).expect("read rust source");
        if let Some((line_no, snippet)) = find_multi_line_prod_ddl(&content) {
            violations.push(format!("  - {rel}:{line_no} -> {snippet}"));
        }
    }

    assert!(
        violations.is_empty(),
        "\n[R-SQLITE-NO-RUNTIME-DDL / ADR-091] New runtime DDL detected outside versioned migrations:\n{}\n\n\
         WHY: Runtime CREATE TABLE / ALTER TABLE statements bypass migration checksums and break Prisma mirror parity.\n\
         HOW TO FIX:\n\
           1. Create a versioned SQL migration in `crates/spec-registry/migrations/V<N>__<slug>.sql`.\n\
           2. Register the migration in `crates/spec-registry/src/pool.rs`.\n\
           3. Mirror the schema change in `prisma/schema.prisma` (do NOT create prisma/migrations/).\n\
           4. Verify with: `npx prisma validate && cargo test -p spec-registry --test no_runtime_ddl_guard`\n",
        violations.join("\n")
    );
}

#[test]
fn allowlist_entries_exist_no_stale_ratchet() {
    let root = repo_root();
    let mut stale = Vec::new();

    for rel in LEGACY_DDL_ALLOWLIST {
        let full = root.join(rel);
        if !full.is_file() {
            stale.push(format!("  - {rel} (file does not exist)"));
            continue;
        }
        let content = fs::read_to_string(&full).expect("read allowlisted file");
        if find_multi_line_prod_ddl(&content).is_none() {
            stale.push(format!("  - {rel} (no longer contains production DDL)"));
        }
    }

    assert!(
        stale.is_empty(),
        "\n[R-SQLITE-NO-RUNTIME-DDL] Stale entries found in LEGACY_DDL_ALLOWLIST:\n{}\n\n\
         HOW TO FIX: Remove these entries from LEGACY_DDL_ALLOWLIST in \
         `crates/spec-registry/tests/no_runtime_ddl_guard.rs` to tighten the ratchet.\n",
        stale.join("\n")
    );
}
