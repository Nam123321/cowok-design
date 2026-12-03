// @story 16.1
// @implements AC-01, AC-04, AC-05 (Model-Agnostic Creative Craft Distillation, Zero-Vendor/CDN/Bias Guard, tier1_index_sha256 Invariance, InteractiveContractLinter)

use html_forge::export_bundler::COWOK_MOTION_RUNTIME_JS;
use plugin_host::motion_qc::{
    validate_interactive_contracts, validate_motion_runtime_script, InteractiveContractDefectCode,
    InteractiveContractLinter, PARITY_MOTION_ALLOWLIST,
};
use plugin_host::{
    mount_canonical_or_default_design_craft_plugin, parse_and_validate_skill_frontmatter,
    scan_skill_markdown_safety, UnifiedSkillCatalog, MAX_TIER1_SKILL_TOKENS,
};
use std::path::{Path, PathBuf};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("plugin-host crate must reside at crates/plugin-host")
        .to_path_buf()
}

#[test]
fn distilled_creative_direction_recipes_and_lessons_are_model_agnostic_and_vendor_free() {
    let root = workspace_root();
    let dc_dir = root.join("packages/design-craft");

    let mount = mount_canonical_or_default_design_craft_plugin(&root)
        .expect("packages/design-craft must mount cleanly with creative-direction registered");
    assert!(mount
        .manifest
        .readiness_skill_map
        .get("L2")
        .expect("L2 must exist")
        .contains(&"creative-direction".to_string()));
    assert!(mount
        .registry
        .skill_md_sha256("creative-direction")
        .is_some());

    let skill_path = dc_dir.join("skills/creative-direction/SKILL.md");
    let skill_raw = std::fs::read_to_string(&skill_path).expect("read creative-direction SKILL.md");
    let fm = parse_and_validate_skill_frontmatter(&skill_raw)
        .expect("creative-direction frontmatter must pass agentskills.io validator");
    assert_eq!(fm.name, "creative-direction");
    assert!(fm.tokens <= MAX_TIER1_SKILL_TOKENS);
    scan_skill_markdown_safety("skills/creative-direction/SKILL.md", &skill_raw)
        .expect("creative-direction SKILL.md must pass safety scan");

    let files_to_audit = [
        dc_dir.join("skills/creative-direction/SKILL.md"),
        dc_dir.join("skills/verify-handoff/SKILL.md"),
        dc_dir.join("agents/design-auditor.md"),
        dc_dir.join("lessons/14-creative-direction-and-anti-template-craft.md"),
        dc_dir.join("lessons/15-combinatorial-brainstorming-and-kinetic-choreography.md"),
        dc_dir.join("references/landing-motion-recipes/kinetic-hero-and-scroll.md"),
        dc_dir.join("references/landing-motion-recipes/interactive-pricing-and-tabs.md"),
        dc_dir.join("references/landing-motion-recipes/hyperframes-and-modals.md"),
    ];

    for path in &files_to_audit {
        let text = std::fs::read_to_string(path)
            .unwrap_or_else(|e| panic!("missing expected file {}: {e}", path.display()));
        let lower = text.to_ascii_lowercase();
        assert!(
            !text.contains("../"),
            "parent-relative link forbidden in {}",
            path.display()
        );
        for forbidden_bias in [
            "claude",
            "gemini",
            "gpt",
            "scrolltrigger",
            "splittext",
            "https://cdn.",
        ] {
            assert!(
                !lower.contains(forbidden_bias),
                "forbidden model/vendor/CDN token '{forbidden_bias}' found in {}",
                path.display()
            );
        }
        assert!(
            !lower.contains("gsap.")
                && !lower.contains("from 'gsap'")
                && !lower.contains("\"gsap\""),
            "GSAP vendor reference forbidden in {}",
            path.display()
        );
    }

    let auditor_md =
        std::fs::read_to_string(dc_dir.join("agents/design-auditor.md")).expect("read auditor");
    assert!(auditor_md.contains("product_write_allowed: false"));
    assert!(auditor_md.contains("Interactive Execution Proof"));
    assert!(auditor_md.contains("DEAD_INTERACTIVE_CONTROL"));
}

#[test]
fn unified_catalog_keeps_tier1_index_sha256_invariant_on_crud_prompts() {
    let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-16-1", None);
    assert!(catalog.get("creative-direction").is_some());

    let snap_base = catalog.snapshot();
    let snap_crud = catalog.filter_snapshot("Build CRUD admin table and login form");
    let snap_showcase = catalog.filter_snapshot("Design kinetic HyperFrames showcase landing");

    assert_eq!(snap_base.tier1_index_sha256, snap_crud.tier1_index_sha256);
    assert_eq!(
        snap_base.tier1_index_sha256,
        snap_showcase.tier1_index_sha256
    );

    let eval_crud =
        catalog.evaluate_jit_optional_packs("Build CRUD admin table and login form", &[]);
    for pack in eval_crud {
        assert!(
            !pack.active && !pack.jit_injected,
            "optional pack '{}' must stay inactive on baseline CRUD prompt",
            pack.pack_id
        );
    }
}

#[test]
fn interactive_contract_linter_and_runtime_script_enforce_parity_pairing_and_a11y() {
    for required in [
        "hyperframes-play",
        "hyperframes-scrubber",
        "parallax",
        "magnetic",
        "constellation",
        "pricing-toggle",
        "modal-open",
        "modal-close",
        "tabs",
    ] {
        assert!(
            PARITY_MOTION_ALLOWLIST.contains(&required),
            "parity allowlist missing '{required}'"
        );
    }

    // Exported COWOK_MOTION_RUNTIME_JS passes canonical Story 15.3/16.1 runtime validator
    let rt_report = validate_motion_runtime_script(COWOK_MOTION_RUNTIME_JS);
    assert!(
        rt_report.passed,
        "COWOK_MOTION_RUNTIME_JS failed runtime QC: {:?}",
        rt_report.violations
    );

    let valid_html = r#"<!DOCTYPE html><html><body>
      <section data-cowok-storyboard="hero">
        <div data-cowok-frame="0">Frame 1</div>
        <div data-cowok-frame="100" hidden>Frame 2</div>
        <button type="button" data-cowok-motion="hyperframes-play">Play</button>
        <div data-cowok-motion="hyperframes-scrubber" role="slider" tabindex="0" aria-label="Timeline" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
      </section>
      <div data-cowok-motion="tabs">
        <button type="button" data-cowok-tab="a" aria-selected="true">A</button>
        <div data-cowok-tab-panel="a">Panel A</div>
      </div>
      <div data-cowok-motion="pricing-toggle">
        <button type="button" data-cowok-billing="annual">Annual</button>
        <span data-cowok-price-annual="$39" data-cowok-price-monthly="$49">$39</span>
      </div>
      <button type="button" data-cowok-modal-open="demo">Open</button>
      <div data-cowok-modal="demo" hidden><button type="button" data-cowok-motion="modal-close">Close</button></div>
    </body></html>"#;
    let ok = InteractiveContractLinter::validate_interactive_contracts(valid_html);
    assert!(
        ok.passed,
        "expected valid interactive HTML to pass: {:?}",
        ok.defects
    );
    assert!(ok.controls_checked >= 6);

    let broken_html = r#"<!DOCTYPE html><html><body>
      <div data-cowok-motion="unknown-slop-fx">Bad</div>
      <div data-cowok-motion="hyperframes-scrubber">Missing slider role</div>
      <button type="button" data-cowok-motion="hyperframes-play">Play</button>
      <div data-cowok-motion="pricing-toggle"><button type="button" data-cowok-billing="annual">Annual</button></div>
      <button type="button" data-cowok-tab="missing-tab">Tab</button>
      <button type="button" data-cowok-modal-open="ghost-modal">Open Modal</button>
    </body></html>"#;
    let bad = validate_interactive_contracts(broken_html);
    assert!(!bad.passed);
    assert!(bad
        .defects
        .iter()
        .any(|d| d.code == InteractiveContractDefectCode::UnpairedTarget
            && d.control_kind == "modal-open"));
    assert!(bad.defects.iter().any(
        |d| d.code == InteractiveContractDefectCode::UnpairedTarget && d.control_kind == "tabs"
    ));
    assert!(bad
        .defects
        .iter()
        .any(|d| d.code == InteractiveContractDefectCode::UnpairedTarget
            && d.control_kind == "pricing-toggle"));
    assert!(bad
        .defects
        .iter()
        .any(|d| d.code == InteractiveContractDefectCode::UnpairedTarget
            && d.control_kind == "unknown-slop-fx"));
    assert!(bad
        .defects
        .iter()
        .any(|d| d.code == InteractiveContractDefectCode::MissingReducedMotionA11y));

    // LOW-12: whitespace around `=` still counts controls_checked
    let spaced_html = r#"<div data-cowok-motion = "tabs"><button data-cowok-tab = "x">X</button><div data-cowok-tab-panel="x">X</div></div>"#;
    let spaced = validate_interactive_contracts(spaced_html);
    assert!(spaced.passed);
    assert_eq!(spaced.controls_checked, 2);
}
