// @story 17.10
// @implements Gate-2 (PR-tier harness eval gate executes 26-prompt skill + JIT lesson routing and fails closed on leak/tamper)
use std::fs;
use std::path::{Path, PathBuf};

use harness_daemon::eval_runner_suites::evaluate_routing_eval_suite;
use serde_json::{json, Value};
use tempfile::TempDir;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("workspace root")
        .to_path_buf()
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).expect("mkdir dst");
    for entry in fs::read_dir(src).expect("read_dir src") {
        let entry = entry.expect("dir entry");
        let ty = entry.file_type().expect("file_type");
        if ty.is_symlink() {
            continue;
        }
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target);
        } else if ty.is_file() {
            fs::copy(entry.path(), &target).expect("copy file");
        }
    }
}

#[test]
fn pr_tier_routing_eval_gate_passes_all_26_prompts_skills_and_jit_lessons() {
    let summary = evaluate_routing_eval_suite(&repo_root())
        .expect("routing-eval.json present in workspace root");
    assert!(
        summary.passed,
        "Routing eval gate failed ({}/{} passed, {} leaks): {:#?}",
        summary.passed_cases, summary.total_cases, summary.forbidden_leaks, summary.failures
    );
    assert_eq!(summary.total_cases, 26);
    assert_eq!(summary.passed_cases, 26);
    assert_eq!(summary.forbidden_leaks, 0);
    assert!((summary.pass_rate - 1.0).abs() < f64::EPSILON);
}

#[test]
fn pr_tier_routing_eval_gate_fails_closed_when_forbidden_skill_leaks() {
    let tmp = TempDir::new().expect("tempdir");
    let src_dc = repo_root().join("packages/design-craft");
    let dst_dc = tmp.path().join("packages/design-craft");
    copy_dir_recursive(&src_dc, &dst_dc);

    let fixture_path = dst_dc.join("evals/routing-eval.json");
    let mut parsed: Value =
        serde_json::from_str(&fs::read_to_string(&fixture_path).unwrap()).unwrap();
    // Inject an impossible constraint into case 0 so gate failure path is proven fail-closed
    parsed["cases"][0]["forbiddenSkills"] = json!(["surface-shader-fx"]);
    fs::write(
        &fixture_path,
        serde_json::to_string_pretty(&parsed).unwrap(),
    )
    .unwrap();

    let summary =
        evaluate_routing_eval_suite(tmp.path()).expect("poisoned routing fixture is evaluated");
    assert!(
        !summary.passed,
        "Routing eval gate MUST fail closed when a forbidden skill leaks"
    );
    assert!(summary.forbidden_leaks >= 1);
    assert!(!summary.failures.is_empty());

    // Also fail closed if full skills/ exists while evals/routing-eval.json is deleted
    fs::remove_file(&fixture_path).expect("remove fixture");
    let missing_summary = evaluate_routing_eval_suite(tmp.path())
        .expect("workspace with packages/design-craft/skills MUST fail closed when routing-eval.json is missing");
    assert!(!missing_summary.passed);
    assert_eq!(missing_summary.failures[0].case_id, "fixture-missing");
}
