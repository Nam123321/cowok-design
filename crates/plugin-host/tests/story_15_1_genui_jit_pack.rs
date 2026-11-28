// @story 15.1
// @implements AC-02, AC-03, AC-04, AC-05 (OptionalPeerSpec local-jit-pack, tier1_index_sha256 Invariance, GenUI/SVG Sanitizer, 390px Bounds & @media print Freeze)

use plugin_host::{
    check_media_print_freeze_contract, check_responsive_390_contract,
    mount_canonical_or_default_design_craft_plugin, sanitize_genui_diagram_html,
    validate_and_sanitize_genui_fragment, verify_390px_element_bounds, DefaultMountError,
    ElementBoundsSample, OptionalPeerSpec, UnifiedCatalogError, UnifiedSkillCatalog,
    CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS,
};
use std::path::{Path, PathBuf};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("plugin-host crate must reside at crates/plugin-host")
        .to_path_buf()
}

fn copy_dir_all(src: &Path, dst: &Path) {
    std::fs::create_dir_all(dst).expect("create temp dir");
    for entry in std::fs::read_dir(src).expect("read dir") {
        let entry = entry.expect("dir entry");
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_all(&path, &target);
        } else {
            std::fs::copy(&path, &target).expect("copy file");
        }
    }
}

#[test]
fn canonical_design_craft_mounts_local_jit_pack_and_preserves_upstream_peers() {
    let mount = mount_canonical_or_default_design_craft_plugin(&workspace_root())
        .expect("canonical packages/design-craft must mount cleanly");

    let rea = mount
        .manifest
        .optional_peers
        .iter()
        .find(|p| p.id == "rea-upstream")
        .expect("rea-upstream must exist");
    assert_eq!(rea.kind, "upstream-github-mcp");
    assert!(rea.repo_url.starts_with("https://github.com/"));

    let dash = mount
        .manifest
        .optional_peers
        .iter()
        .find(|p| p.id == "dashboard-design-upstream")
        .expect("dashboard-design-upstream must exist");
    assert_eq!(dash.kind, "upstream-github-skill");
    assert!(dash.repo_url.starts_with("https://github.com/"));

    let diag = mount
        .manifest
        .optional_peers
        .iter()
        .find(|p| p.id == "diagram-infographic")
        .expect("diagram-infographic local-jit-pack must be declared in optionalPeers");
    assert_eq!(diag.kind, "local-jit-pack");
    assert!(diag.repo_url.is_empty());
    assert!(diag.repo_url_opt().is_none());
    assert!(diag.is_local_jit_pack());
    assert_eq!(
        diag.local_path.as_deref(),
        Some("optional-packs/diagram-infographic")
    );
    assert!(!diag.default_opt_in);
    assert!(!diag.triggers.is_empty());
    assert!(!diag.negative_keywords.is_empty());

    // Backward compatibility: deserializing a local-jit-pack without repoUrl or with null repoUrl works cleanly.
    let parsed_null: OptionalPeerSpec = serde_json::from_str(
        r#"{
          "id": "diagram-infographic",
          "kind": "local-jit-pack",
          "repoUrl": null,
          "localPath": "optional-packs/diagram-infographic",
          "purpose": "SVG diagrams",
          "fallback": "skills/craft/archify-diagram/SKILL.md"
        }"#,
    )
    .expect("null repoUrl should deserialize cleanly");
    assert!(parsed_null.repo_url.is_empty());
}

#[test]
fn rejects_local_jit_pack_path_traversal_and_symlink_escape() {
    let tmp = tempfile::tempdir().expect("tempdir");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp.path().join("packages/builtin-skills/skills"),
    );

    let manifest_path = tmp.path().join("packages/design-craft/plugin.json");
    let orig = std::fs::read_to_string(&manifest_path).expect("read plugin.json");

    // 1. Reject `..` traversal in localPath
    let traversal = orig.replace(
        "\"optional-packs/diagram-infographic\"",
        "\"../../etc/passwd\"",
    );
    std::fs::write(&manifest_path, traversal).expect("write traversal manifest");
    let err = mount_canonical_or_default_design_craft_plugin(tmp.path()).unwrap_err();
    assert!(
        matches!(err, DefaultMountError::InvalidOptionalPeer(_)),
        "expected InvalidOptionalPeer for path traversal, got {err:?}"
    );

    // 2. Reject symlink localPath directory under Zero-Trust mount policy
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        std::fs::write(&manifest_path, &orig).expect("restore plugin.json");
        let pack_dir = tmp
            .path()
            .join("packages/design-craft/optional-packs/diagram-infographic");
        let outside_dir = tmp.path().join("outside-pack");
        copy_dir_all(&pack_dir, &outside_dir);
        std::fs::remove_dir_all(&pack_dir).expect("remove real pack dir");
        symlink(&outside_dir, &pack_dir).expect("create symlink pack dir");

        let err = mount_canonical_or_default_design_craft_plugin(tmp.path()).unwrap_err();
        assert!(
            matches!(err, DefaultMountError::SymlinkRejected(_)),
            "expected SymlinkRejected for symlink local-jit-pack, got {err:?}"
        );
    }
}

#[test]
fn optional_jit_pack_preserves_tier1_index_sha256_and_enforces_vi_en_negative_keyword_guard() {
    let tmp_with_pack = tempfile::tempdir().expect("tempdir with pack");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp_with_pack.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp_with_pack.path().join("packages/builtin-skills/skills"),
    );

    let tmp_without_pack = tempfile::tempdir().expect("tempdir without pack");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp_without_pack.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp_without_pack
            .path()
            .join("packages/builtin-skills/skills"),
    );
    // Remove diagram-infographic peer + optional-packs directory from baseline fixture
    std::fs::remove_dir_all(
        tmp_without_pack
            .path()
            .join("packages/design-craft/optional-packs"),
    )
    .expect("remove optional-packs");
    let baseline_manifest_path = tmp_without_pack
        .path()
        .join("packages/design-craft/plugin.json");
    let mut manifest_json: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(&baseline_manifest_path).expect("read baseline plugin.json"),
    )
    .expect("parse plugin.json");
    if let Some(peers) = manifest_json
        .get_mut("optionalPeers")
        .and_then(|v| v.as_array_mut())
    {
        peers.retain(|p| p.get("kind").and_then(|v| v.as_str()) != Some("local-jit-pack"));
    }
    std::fs::write(
        &baseline_manifest_path,
        serde_json::to_string_pretty(&manifest_json).unwrap(),
    )
    .expect("write baseline plugin.json");

    let cat_with = UnifiedSkillCatalog::discover(tmp_with_pack.path(), None, "tenant-15", None);
    let cat_without =
        UnifiedSkillCatalog::discover(tmp_without_pack.path(), None, "tenant-15", None);

    // BS-08: Installing optional-packs/diagram-infographic MUST NOT change Zone-1 tier1_index_sha256 or catalog_sha256!
    assert_eq!(
        cat_with.tier1_index_sha256(),
        cat_without.tier1_index_sha256(),
        "optional JIT pack must not pollute Zone-1 tier1_index_sha256"
    );
    assert_eq!(cat_with.catalog_sha256(), cat_without.catalog_sha256());

    // Filtering snapshots across CRUD vs Diagram prompts also keeps tier1_index_sha256 byte-identical
    let snap_base = cat_with.snapshot();
    let snap_crud = cat_with.filter_snapshot("Build CRUD admin table and login form");
    let snap_diag = cat_with.filter_snapshot("Vẽ sơ đồ kiến trúc topology cho pipeline");
    assert_eq!(snap_base.tier1_index_sha256, snap_crud.tier1_index_sha256);
    assert_eq!(snap_base.tier1_index_sha256, snap_diag.tier1_index_sha256);

    // EC-E15-10: VI/EN trigger activation vs negative-keyword guard
    let eval_vi_all = cat_with.evaluate_jit_optional_packs("Vẽ sơ đồ kiến trúc luồng dữ liệu", &[]);
    let eval_vi_diagram = eval_vi_all
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluation present");
    assert!(eval_vi_diagram.active);
    assert!(eval_vi_diagram.jit_injected);

    let eval_en_all =
        cat_with.evaluate_jit_optional_packs("Create an architecture map and DAG flowchart", &[]);
    let eval_en_diagram = eval_en_all
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluation present");
    assert!(eval_en_diagram.active);
    assert!(eval_en_diagram.jit_injected);

    let eval_crud_all =
        cat_with.evaluate_jit_optional_packs("CRUD admin table and user settings form", &[]);
    let eval_crud = eval_crud_all
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluation present");
    assert!(!eval_crud.active);
    assert!(!eval_crud.jit_injected);
    assert!(!eval_crud.blocked_by_negative_keywords.is_empty());

    let eval_vi_crud_all =
        cat_with.evaluate_jit_optional_packs("Quản lý danh sách người dùng và bảng đơn giản", &[]);
    let eval_vi_crud = eval_vi_crud_all
        .iter()
        .find(|e| e.pack_id == "diagram-infographic")
        .expect("diagram-infographic evaluation present");
    assert!(!eval_vi_crud.active);
    assert!(!eval_vi_crud.jit_injected);

    // Lazy Tier-2 / Tier-3 pack body + reference loading + path-jail check
    let body = cat_with
        .load_optional_pack_body("diagram-infographic")
        .expect("load diagram-infographic SKILL.md");
    assert!(body.contains("Diagram & Infographic JIT Pack"));

    let ref_doc = cat_with
        .load_optional_pack_reference(
            "diagram-infographic",
            "references/svg-diagram-and-print-contract.md",
        )
        .expect("load Tier-3 contract ref");
    assert!(ref_doc.contains("@media print"));

    assert!(matches!(
        cat_with.load_optional_pack_reference("diagram-infographic", "../../plugin.json"),
        Err(UnifiedCatalogError::PathTraversal(_))
    ));
}

#[test]
fn genui_guard_rejects_xss_foreign_object_cdn_remote_https_and_enforces_390px_print_contracts() {
    let malicious_cases = [
        ("GENUI_FORBIDDEN_SCRIPT", "<svg viewBox=\"0 0 100 100\"><script>alert(1)</script></svg>"),
        ("GENUI_FORBIDDEN_EVENT_HANDLER", "<svg viewBox=\"0 0 100 100\"><rect onclick=\"alert(1)\" width=\"10\" height=\"10\"/></svg>"),
        ("GENUI_FORBIDDEN_JAVASCRIPT_URI", "<a href=\"javascript:alert(1)\">Click</a>"),
        ("GENUI_FORBIDDEN_FOREIGN_OBJECT", "<svg viewBox=\"0 0 100 100\"><foreignObject width=\"50\" height=\"50\"><div>XSS</div></foreignObject></svg>"),
        ("GENUI_FORBIDDEN_DATA_SVG_URI", "<img src=\"data:image/svg+xml;utf8,<svg></svg>\" />"),
        ("GENUI_FORBIDDEN_EXTERNAL_CDN", "<link rel=\"stylesheet\" href=\"https://cdn.jsdelivr.net/npm/x.css\" />"),
        ("GENUI_FORBIDDEN_REMOTE_URL", "<img src=\"https://evil.example.com/beacon.png\" />"),
    ];

    for (expected_code, payload) in malicious_cases {
        let report = validate_and_sanitize_genui_fragment(payload, false, false);
        assert!(
            !report.passed,
            "expected GenUI guard to reject {expected_code}: {payload}"
        );
        assert!(
            report.violations.iter().any(|v| v.code == expected_code),
            "expected violation code '{expected_code}', got {:?}",
            report.violations
        );
    }

    // Missing @media print & illegible SVG text (< 10px) must fail strict diagram QC
    let weak_diagram = r#"<!DOCTYPE html><html><head><style>.card{width:100px}</style></head><body><svg viewBox="0 0 200 80"><text x="10" y="20" font-size="8">Tiny</text></svg></body></html>"#;
    let err = sanitize_genui_diagram_html(weak_diagram).expect_err("must reject missing print/responsive/tiny text");
    assert!(err.iter().any(|v| v.code == "GENUI_SVG_ILLEGIBLE_TEXT"));
    assert!(err.iter().any(|v| v.code == "GENUI_PRINT_MISSING_MEDIA_BLOCK"));

    // 390px element bounds sweep check
    assert!(verify_390px_element_bounds(&[ElementBoundsSample {
        selector: ".genui-diagram-frame".to_string(),
        right: 374.0,
        scroll_width: 358.0,
        client_width: 358.0,
    }])
    .is_ok());

    let overflow_err = verify_390px_element_bounds(&[ElementBoundsSample {
        selector: ".wide-svg-wrap".to_string(),
        right: 432.0,
        scroll_width: 420.0,
        client_width: 360.0,
    }])
    .expect_err("must fail 390px element bounds overflow");
    assert!(overflow_err
        .iter()
        .any(|v| v.code == "GENUI_390_ELEMENT_RIGHT_OVERFLOW"));
    assert!(overflow_err
        .iter()
        .any(|v| v.code == "GENUI_390_ELEMENT_SCROLL_OVERFLOW"));

    // Valid canonical offline GenUI + SVG + responsive + @media print freeze fragment MUST pass cleanly
    let clean_html = format!(
        r#"<!DOCTYPE html>
<html>
<head><title>GenUI Proof</title><style>{CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS}</style></head>
<body>
  <main class="genui-bento-card" data-ff-id="ff-genui-main">
    <div class="genui-diagram-frame" data-ff-id="ff-diagram-wrap">
      <svg viewBox="0 0 360 120" role="img" aria-label="Pipeline DAG">
        <rect x="12" y="20" width="96" height="44" rx="8" fill="none" stroke="currentColor" stroke-width="1.5" />
        <text x="60" y="46" text-anchor="middle" font-size="12" fill="currentColor">Stage 1</text>
      </svg>
    </div>
    <div role="tabpanel" class="genui-tab-panel" data-ff-id="ff-panel-1"><p>Proof details</p></div>
  </main>
</body>
</html>"#
    );
    assert!(check_responsive_390_contract(&clean_html).is_ok());
    assert!(check_media_print_freeze_contract(&clean_html).is_ok());
    let (sanitized, sha) =
        sanitize_genui_diagram_html(&clean_html).expect("clean GenUI diagram must pass");
    assert_eq!(sha.len(), 64);
    assert!(
        sanitized.to_ascii_lowercase().contains("viewbox="),
        "sanitized HTML lost SVG viewBox attribute: {sanitized}"
    );
}

#[test]
fn genui_guard_blocks_quote_and_entity_bypasses_and_enforces_balanced_css_and_viewbox_scaled_text() {
    // 1. Quote-aware tag scanner catches `>` inside attribute values
    for (expected_code, payload) in [
        (
            "GENUI_FORBIDDEN_EVENT_HANDLER",
            r#"<div title="a>b" onclick="alert(1)">Click</div>"#,
        ),
        (
            "GENUI_FORBIDDEN_EXTERNAL_CDN",
            r#"<link title=">" rel="stylesheet" href="https://cdn.example.com/app.css" />"#,
        ),
        (
            "GENUI_FORBIDDEN_JAVASCRIPT_URI",
            r#"<a href="&#106;avascript:alert(1)">Link</a>"#,
        ),
        (
            "GENUI_FORBIDDEN_JAVASCRIPT_URI",
            r#"<a href="java&#x09;script&colon;alert(1)">TabLink</a>"#,
        ),
        (
            "GENUI_FORBIDDEN_REMOTE_URL",
            r#"<img src="https&#58;//evil.example.com/beacon.png" />"#,
        ),
    ] {
        let report = validate_and_sanitize_genui_fragment(payload, false, false);
        assert!(
            !report.passed,
            "expected GenUI guard to reject {expected_code} for payload: {payload}"
        );
        assert!(
            report.violations.iter().any(|v| v.code == expected_code),
            "expected {expected_code}, got {:?}",
            report.violations
        );
    }

    // 2. Balanced-brace @media print check rejects rules placed outside @media print or missing [hidden]
    let outside_print = r#"<!DOCTYPE html><html><head><style>
      .card { width: min(100%, 480px); max-width: 100%; }
      @media (max-width: 900px) { .card { width: 100%; } }
      @media print { .unrelated { color: black; } }
      [role="tabpanel"], [hidden], [data-genui-collapsed="true"], details {
        display: block !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;
      }
    </style></head><body><svg viewBox="0 0 200 80"><text x="20" y="30" font-size="12">Ok</text></svg></body></html>"#;
    let err_outside = check_media_print_freeze_contract(outside_print)
        .expect_err("rules after closing @media print brace must not satisfy print freeze");
    assert!(err_outside
        .iter()
        .any(|v| v.code == "GENUI_PRINT_TABS_NOT_EXPANDED"));

    let missing_hidden_print = r#"@media print {
      [role="tabpanel"], [data-genui-collapsed="true"], details {
        display: block !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;
      }
    }"#;
    let err_hidden = check_media_print_freeze_contract(missing_hidden_print)
        .expect_err("missing [hidden] in @media print must fail");
    assert!(err_hidden
        .iter()
        .any(|v| v.code == "GENUI_PRINT_TABS_NOT_EXPANDED"));

    // 3. Per-rule 390px responsive check requires @media (max-width: ...) and per-block max-width: 100%
    let min_width_only_media = r#"
      .card { max-width: 100%; width: 640px; }
      .uncontained { width: 640px; }
      @media (min-width: 1200px) { .card { width: 900px; } }
    "#;
    let resp_err = check_responsive_390_contract(min_width_only_media)
        .expect_err("missing max-width media query and uncontained 640px rule must fail");
    assert!(resp_err
        .iter()
        .any(|v| v.code == "GENUI_RESPONSIVE_MISSING_MEDIA_QUERY"));
    assert!(resp_err
        .iter()
        .any(|v| v.code == "GENUI_RESPONSIVE_FIXED_WIDE_PX"));

    // 4. SVG <tspan>, CSS font-size, and viewBox-scaled effective px at 390px
    let scaled_tiny_svg = format!(
        r#"<!DOCTYPE html><html><head><style>{CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS}</style></head><body>
        <svg viewBox="0 0 800 200"><text x="20" y="40" font-size="16">Too small at 390px</text></svg>
        </body></html>"#
    );
    let err_scaled = sanitize_genui_diagram_html(&scaled_tiny_svg)
        .expect_err("16px in viewBox=800 scales to 7.8px at 390px and must fail");
    assert!(err_scaled
        .iter()
        .any(|v| v.code == "GENUI_SVG_ILLEGIBLE_TEXT"));

    let tiny_tspan_css = format!(
        r#"<!DOCTYPE html><html><head><style>{CANONICAL_GENUI_PRINT_AND_RESPONSIVE_CSS} .tiny-label {{ font-size: 8px; }}</style></head><body>
        <svg viewBox="0 0 360 120"><text x="20" y="40" font-size="14">Parent <tspan class="tiny-label">Sub</tspan></text></svg>
        </body></html>"#
    );
    let err_tspan = sanitize_genui_diagram_html(&tiny_tspan_css)
        .expect_err("CSS tiny tspan font-size must fail");
    assert!(err_tspan
        .iter()
        .any(|v| v.code == "GENUI_SVG_ILLEGIBLE_TEXT"));
}

#[test]
fn default_mount_and_catalog_validate_jit_pack_manifests_plurals_and_refined_vi_guards() {
    let tmp = tempfile::tempdir().expect("tempdir");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp.path().join("packages/builtin-skills/skills"),
    );

    let base_mount = mount_canonical_or_default_design_craft_plugin(tmp.path())
        .expect("baseline mount must succeed");

    // Modifying local JIT pack reference changes bundle_fingerprint_sha256
    let ref_path = tmp
        .path()
        .join("packages/design-craft/optional-packs/diagram-infographic/references/svg-diagram-and-print-contract.md");
    let orig_ref = std::fs::read_to_string(&ref_path).expect("read ref");
    std::fs::write(&ref_path, format!("{orig_ref}\n- Updated print check note.\n")).expect("write ref");
    let updated_mount = mount_canonical_or_default_design_craft_plugin(tmp.path())
        .expect("updated reference mount must succeed");
    assert_ne!(
        base_mount.bundle_fingerprint_sha256,
        updated_mount.bundle_fingerprint_sha256
    );

    // Plural triggers & refined VI negative keywords + steps( prefix matching
    let catalog = UnifiedSkillCatalog::discover(tmp.path(), None, "tenant-15", None);
    let eval_plurals = catalog
        .evaluate_jit_optional_packs("Build architecture diagrams and flowcharts", &[]);
    assert!(eval_plurals
        .iter()
        .any(|e| e.pack_id == "diagram-infographic" && e.active));

    let eval_vi_diagram_sso = catalog.evaluate_jit_optional_packs(
        "Vẽ sơ đồ quy trình cài đặt và đăng nhập SSO",
        &[],
    );
    assert!(
        eval_vi_diagram_sso
            .iter()
            .any(|e| e.pack_id == "diagram-infographic" && e.active),
        "Refined VI negative keywords should not block diagram of install/login flow"
    );

    let eval_vi_form_block = catalog.evaluate_jit_optional_packs(
        "Xây dựng form đăng nhập và trang cài đặt bảng quản trị",
        &[],
    );
    assert!(
        eval_vi_form_block
            .iter()
            .any(|e| e.pack_id == "diagram-infographic" && !e.active),
        "VI form/settings negative keywords must block diagram-infographic"
    );

    let eval_steps = catalog.evaluate_jit_optional_packs("Animate with steps(4, end)", &[]);
    assert!(
        eval_steps
            .iter()
            .any(|e| e.pack_id == "sprite-pixel" && e.active),
        "steps( trigger must match steps(4, end)"
    );

    // Unsafe `..` in local-jit-pack manifest referencePaths must be rejected by default_mount
    let pack_manifest_path = tmp
        .path()
        .join("packages/design-craft/optional-packs/diagram-infographic/manifest.json");
    let orig_pack_manifest = std::fs::read_to_string(&pack_manifest_path).expect("read manifest");
    std::fs::write(
        &pack_manifest_path,
        orig_pack_manifest.replace(
            "references/svg-diagram-and-print-contract.md",
            "../../plugin.json",
        ),
    )
    .expect("write bad pack manifest");
    let err = mount_canonical_or_default_design_craft_plugin(tmp.path()).unwrap_err();
    assert!(
        matches!(err, DefaultMountError::InvalidOptionalPeer(_)),
        "expected InvalidOptionalPeer for unsafe referencePaths, got {err:?}"
    );
}
