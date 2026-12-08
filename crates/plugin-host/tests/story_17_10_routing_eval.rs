// @story 17.10
// @implements Gate-1 (26-prompt EN/VI skill routing regression suite & zero domain brand leaks)
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use plugin_host::UnifiedSkillCatalog;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoutingEvalCase {
    id: String,
    category: String,
    #[allow(dead_code)]
    language: String,
    explicit_deliverable_kind: Option<String>,
    prompt: String,
    #[serde(default)]
    expected_all_skills: Vec<String>,
    #[serde(default)]
    expected_any_skills: Vec<String>,
    #[serde(default)]
    forbidden_skills: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoutingEvalFixture {
    suite: String,
    min_pass_rate: f64,
    max_forbidden_leak_rate: f64,
    cases: Vec<RoutingEvalCase>,
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("workspace root")
        .to_path_buf()
}

#[test]
fn routing_eval_26_prompts_achieve_100_percent_precision_and_zero_forbidden_leaks() {
    let root = repo_root();
    let fixture_path = root.join("packages/design-craft/evals/routing-eval.json");
    let raw = fs::read_to_string(&fixture_path).expect("read routing-eval.json");
    let fixture: RoutingEvalFixture = serde_json::from_str(&raw).expect("parse routing-eval.json");

    assert_eq!(fixture.suite, "design-craft-routing-eval-26-v1");
    assert_eq!(
        fixture.cases.len(),
        26,
        "routing-eval.json must define 26 prompts"
    );
    assert!((fixture.min_pass_rate - 1.0).abs() < f64::EPSILON);
    assert!((fixture.max_forbidden_leak_rate - 0.0).abs() < f64::EPSILON);

    let lower_raw = raw.to_ascii_lowercase();
    for brand in [
        "waterline",
        "melune",
        "noverba",
        "dj zak",
        "derdan",
        "cell.core",
    ] {
        assert!(
            !lower_raw.contains(brand),
            "domain brand token `{brand}` must never leak into routing-eval.json"
        );
    }

    let mut categories = BTreeSet::new();
    let catalog = UnifiedSkillCatalog::discover(&root, None, "tenant-routing-eval", None);
    let mut failures = Vec::new();

    for case in &fixture.cases {
        categories.insert(case.category.as_str());
        let deliverable_top5: Vec<String> = catalog
            .route_skills_for_deliverable(
                &case.prompt,
                case.explicit_deliverable_kind.as_deref(),
                5,
            )
            .into_iter()
            .map(|m| m.skill_id)
            .collect();
        let auto_top5: Vec<String> = catalog
            .route_skills_multilingual(&case.prompt, 5)
            .into_iter()
            .map(|m| m.skill_id)
            .collect();

        for (mode, top5) in [
            ("deliverable_aware", &deliverable_top5),
            ("auto_inferred", &auto_top5),
        ] {
            for req in &case.expected_all_skills {
                if !top5.iter().any(|s| s == req) {
                    failures.push(format!(
                        "[{}] ({mode}) missing required `{req}` in {:?} | prompt: {}",
                        case.id, top5, case.prompt
                    ));
                }
            }
            if !case.expected_any_skills.is_empty()
                && !case
                    .expected_any_skills
                    .iter()
                    .any(|exp| top5.iter().any(|s| s == exp))
            {
                failures.push(format!(
                    "[{}] ({mode}) none of expectedAnySkills {:?} in {:?}",
                    case.id, case.expected_any_skills, top5
                ));
            }
            for forbid in &case.forbidden_skills {
                if top5.iter().any(|s| s == forbid) {
                    failures.push(format!(
                        "[{}] ({mode}) forbidden skill `{forbid}` leaked into {:?}",
                        case.id, top5
                    ));
                }
            }
        }
    }

    assert!(categories.contains("creative_uber"));
    assert!(categories.contains("core_domain"));
    assert!(categories.contains("adversarial_confusable"));
    assert!(
        failures.is_empty(),
        "Routing eval failures ({}):\n{}",
        failures.len(),
        failures.join("\n")
    );
}
