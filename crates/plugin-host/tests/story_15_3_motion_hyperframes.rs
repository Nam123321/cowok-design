// @story 15.3
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (motion-hyperframes JIT pack, tier1_index_sha256 Invariance, Offline CSP/GPU 60fps QC, @media print/prefers-reduced-motion Freeze & beforeprint, RAF visibilitychange Pause & Scrubber Keyboard A11y)

use plugin_host::motion_qc::{
    check_gpu_composited_motion, check_hyperframes_scrubber_controls,
    check_motion_print_and_reduced_freeze_contract, sanitize_motion_storyboard_html,
    validate_and_sanitize_motion_html, validate_motion_runtime_script,
    verify_print_and_reduced_motion_reveal, verify_raf_visibility_and_reduced_motion_pause,
    MotionFrameSample, RafRuntimeStateSample, CANONICAL_MOTION_PRINT_AND_REDUCED_CSS,
};
use plugin_host::{
    parse_and_validate_skill_frontmatter, scan_skill_markdown_safety, UnifiedCatalogError,
    UnifiedSkillCatalog, MAX_TIER1_SKILL_TOKENS,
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
fn motion_hyperframes_pack_conforms_to_agentskills_frontmatter_and_safety_scans() {
    let pack_dir = workspace_root().join("packages/design-craft/optional-packs/motion-hyperframes");
    let manifest_raw =
        std::fs::read_to_string(pack_dir.join("manifest.json")).expect("read manifest.json");
    let manifest: plugin_host::OptionalJitPackManifest =
        serde_json::from_str(&manifest_raw).expect("parse OptionalJitPackManifest");

    assert_eq!(manifest.id, "motion-hyperframes");
    assert_eq!(manifest.kind, "local-jit-pack");
    assert!(!manifest.default_opt_in);
    assert!(!manifest.triggers.is_empty());
    assert!(!manifest.negative_keywords.is_empty());
    assert_eq!(
        manifest.reference_paths,
        vec![
            "references/hyperframes-storyboard.md".to_string(),
            "references/60fps-css-choreography.md".to_string()
        ]
    );

    let skill_md = std::fs::read_to_string(pack_dir.join("SKILL.md")).expect("read SKILL.md");
    let fm = parse_and_validate_skill_frontmatter(&skill_md)
        .expect("motion-hyperframes SKILL.md frontmatter must pass agentskills.io validator");
    assert_eq!(fm.name, "motion-hyperframes");
    assert!(
        fm.tokens <= MAX_TIER1_SKILL_TOKENS,
        "YAML frontmatter {} tokens exceeds 100-token budget",
        fm.tokens
    );
    assert!(
        !skill_md.contains("../") && !skill_md.contains("..\\"),
        "SKILL.md must not contain parent-relative '..' links"
    );
    scan_skill_markdown_safety("SKILL.md", &skill_md)
        .expect("motion-hyperframes SKILL.md must pass safety scan");

    for ref_rel in &manifest.reference_paths {
        let ref_content =
            std::fs::read_to_string(pack_dir.join(ref_rel)).expect("read reference doc");
        assert!(
            !ref_content.contains("../") && !ref_content.contains("..\\"),
            "{ref_rel} must not contain parent-relative '..' links"
        );
        scan_skill_markdown_safety(ref_rel, &ref_content)
            .unwrap_or_else(|e| panic!("{ref_rel} failed safety scan: {e}"));
    }
}

#[test]
fn motion_hyperframes_preserves_tier1_index_sha256_and_enforces_vi_en_jit_routing() {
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
    let removed_pack_dir = tmp_without_pack
        .path()
        .join("packages/design-craft/optional-packs/motion-hyperframes");
    if removed_pack_dir.exists() {
        std::fs::remove_dir_all(&removed_pack_dir).expect("remove motion-hyperframes pack");
    }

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
        peers.retain(|p| p.get("id").and_then(|v| v.as_str()) != Some("motion-hyperframes"));
    }
    std::fs::write(
        &baseline_manifest_path,
        serde_json::to_string_pretty(&manifest_json).unwrap(),
    )
    .expect("write baseline plugin.json");

    let cat_with = UnifiedSkillCatalog::discover(tmp_with_pack.path(), None, "tenant-15-3", None);
    let cat_without =
        UnifiedSkillCatalog::discover(tmp_without_pack.path(), None, "tenant-15-3", None);

    // AC-02 / BS-08: Installing motion-hyperframes MUST NOT alter Zone-1 tier1_index_sha256 or catalog_sha256.
    assert_eq!(
        cat_with.tier1_index_sha256(),
        cat_without.tier1_index_sha256(),
        "motion-hyperframes must not pollute Zone-1 tier1_index_sha256"
    );
    assert_eq!(cat_with.catalog_sha256(), cat_without.catalog_sha256());

    let snap_base = cat_with.snapshot();
    let snap_crud = cat_with.filter_snapshot("Build CRUD admin table and login form");
    let snap_motion =
        cat_with.filter_snapshot("Showcase landing page with HyperFrames storyboard and data beam");
    assert_eq!(snap_base.tier1_index_sha256, snap_crud.tier1_index_sha256);
    assert_eq!(snap_base.tier1_index_sha256, snap_motion.tier1_index_sha256);

    // EN trigger activation
    let eval_en = cat_with.evaluate_jit_optional_packs(
        "Build a showcase landing page with HyperFrames storyboard and 60fps data beam choreography",
        &[],
    );
    let mh_en = eval_en
        .iter()
        .find(|e| e.pack_id == "motion-hyperframes")
        .expect("motion-hyperframes evaluation present");
    assert!(mh_en.active);
    assert!(mh_en.jit_injected);
    assert!(!mh_en.matched_triggers.is_empty());

    // VI trigger activation
    let eval_vi = cat_with.evaluate_jit_optional_packs(
        "Thiết kế trang trình diễn với hiệu ứng chuyển động khung hình HyperFrames",
        &[],
    );
    let mh_vi = eval_vi
        .iter()
        .find(|e| e.pack_id == "motion-hyperframes")
        .expect("motion-hyperframes evaluation present");
    assert!(mh_vi.active);
    assert!(mh_vi.jit_injected);

    // EN & VI CRUD negative-keyword isolation (EC-E15-10, AC-05)
    let eval_crud_en =
        cat_with.evaluate_jit_optional_packs("Create a CRUD admin table and login form", &[]);
    let mh_crud_en = eval_crud_en
        .iter()
        .find(|e| e.pack_id == "motion-hyperframes")
        .unwrap();
    assert!(!mh_crud_en.active);
    assert!(!mh_crud_en.jit_injected);
    assert!(!mh_crud_en.blocked_by_negative_keywords.is_empty());

    let eval_crud_vi = cat_with
        .evaluate_jit_optional_packs("Quản lý danh sách người dùng và bảng đơn giản", &[]);
    let mh_crud_vi = eval_crud_vi
        .iter()
        .find(|e| e.pack_id == "motion-hyperframes")
        .unwrap();
    assert!(!mh_crud_vi.active);
    assert!(!mh_crud_vi.jit_injected);

    // Tier-2 / Tier-3 lazy loading + path-jail enforcement
    let body = cat_with
        .load_optional_pack_body("motion-hyperframes")
        .expect("load motion-hyperframes SKILL.md");
    assert!(body.contains("Motion Choreography & HyperFrames JIT Pack"));

    let ref_storyboard = cat_with
        .load_optional_pack_reference(
            "motion-hyperframes",
            "references/hyperframes-storyboard.md",
        )
        .expect("load hyperframes-storyboard.md");
    assert!(ref_storyboard.contains("visibilitychange"));

    let ref_css = cat_with
        .load_optional_pack_reference(
            "motion-hyperframes",
            "references/60fps-css-choreography.md",
        )
        .expect("load 60fps-css-choreography.md");
    assert!(ref_css.contains("@media print"));

    assert!(matches!(
        cat_with.load_optional_pack_reference("motion-hyperframes", "../../plugin.json"),
        Err(UnifiedCatalogError::PathTraversal(_))
    ));
}

#[test]
fn motion_qc_rejects_offline_csp_violations_and_non_gpu_animations() {
    let malicious_cases = [
        (
            "MOTION_FORBIDDEN_SCRIPT",
            "<div class=\"hf-stage\"><script>alert(1)</script></div>",
        ),
        (
            "MOTION_FORBIDDEN_EVENT_HANDLER",
            "<button type=\"button\" onclick=\"alert(1)\">Replay</button>",
        ),
        (
            "MOTION_FORBIDDEN_JAVASCRIPT_URI",
            "<a href=\"javascript:void(0)\">Play</a>",
        ),
        (
            "MOTION_FORBIDDEN_FOREIGN_OBJECT",
            "<svg viewBox=\"0 0 100 100\"><foreignObject width=\"20\" height=\"20\"><div>x</div></foreignObject></svg>",
        ),
        (
            "MOTION_FORBIDDEN_DATA_SVG_URI",
            "<img src=\"data:image/svg+xml;utf8,<svg></svg>\" />",
        ),
        (
            "MOTION_FORBIDDEN_EXTERNAL_CDN",
            "<link rel=\"stylesheet\" href=\"https://cdn.example.com/motion.css\" />",
        ),
        (
            "MOTION_FORBIDDEN_REMOTE_URL",
            "<img src=\"https://remote.example.com/poster.png\" />",
        ),
    ];

    for (expected_code, payload) in malicious_cases {
        let report = validate_and_sanitize_motion_html(payload, false);
        assert!(
            !report.passed,
            "expected motion QC to reject {expected_code}: {payload}"
        );
        assert!(
            report.violations.iter().any(|v| v.code == expected_code),
            "expected violation code '{expected_code}', got {:?}",
            report.violations
        );
    }

    // Non-GPU layout-thrashing @keyframes & transition: all must fail 60fps check (AC-03)
    let non_gpu_html = format!(
        r#"<!DOCTYPE html><html><head><style>
        {CANONICAL_MOTION_PRINT_AND_REDUCED_CSS}
        @keyframes badSlide {{ from {{ left: 0px; margin-top: 16px; }} to {{ left: 100px; margin-top: 0px; }} }}
        .hf-bad {{ transition: width 300ms ease, all 200ms linear; }}
        </style></head><body>
        <main class="hf-stage">
          <button type="button" data-hf-action="replay">Replay</button>
          <div role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
        </main></body></html>"#
    );
    let gpu_err = check_gpu_composited_motion(&non_gpu_html).expect_err("must reject layout motion");
    assert!(gpu_err
        .iter()
        .any(|v| v.code == "MOTION_NON_GPU_KEYFRAME_PROPERTY"));
    assert!(gpu_err
        .iter()
        .any(|v| v.code == "MOTION_NON_GPU_TRANSITION_PROPERTY"));

    let full_err = sanitize_motion_storyboard_html(&non_gpu_html)
        .expect_err("strict storyboard sanitizer must reject layout motion");
    assert!(full_err
        .iter()
        .any(|v| v.code == "MOTION_NON_GPU_KEYFRAME_PROPERTY"));
}

#[test]
fn motion_qc_enforces_print_reduced_motion_freeze_beforeprint_raf_pause_and_scrubber_a11y() {
    // 1. Missing @media print & missing prefers-reduced-motion & missing scrubber must fail (AC-04, AC-05)
    let bare_html = r#"<!DOCTYPE html><html><head><style>.hf-scene{opacity:0;}</style></head><body><main class="hf-stage"><div class="hf-scene">Frame</div></main></body></html>"#;
    let freeze_err = check_motion_print_and_reduced_freeze_contract(bare_html)
        .expect_err("must fail missing reduced-motion and print freeze CSS");
    assert!(freeze_err
        .iter()
        .any(|v| v.code == "MOTION_MISSING_PREFERS_REDUCED_MOTION"));
    assert!(freeze_err
        .iter()
        .any(|v| v.code == "MOTION_PRINT_MISSING_MEDIA_BLOCK"));

    let scrubber_err =
        check_hyperframes_scrubber_controls(bare_html).expect_err("must fail missing scrubber");
    assert!(scrubber_err
        .iter()
        .any(|v| v.code == "MOTION_MISSING_REPLAY_BUTTON"));
    assert!(scrubber_err
        .iter()
        .any(|v| v.code == "MOTION_MISSING_ACCESSIBLE_SCRUBBER"));

    // 2. Runtime script validation: requires beforeprint reveal, visibilitychange RAF pause, reduced-motion matchMedia change guard, and full keyboard keys
    let valid_runtime = r#"
    function mountMotion(stage, scrubber, replayBtn) {
      let raf = 0;
      const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
      rm.addEventListener('change', () => {
        if (rm.matches) cancelAnimationFrame(raf);
      });
      function step() {
        if (document.hidden || rm.matches) {
          cancelAnimationFrame(raf);
          return;
        }
        raf = requestAnimationFrame(step);
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) cancelAnimationFrame(raf);
      });
      window.addEventListener('beforeprint', () => {
        stage.querySelectorAll('[data-hf-reveal]').forEach((node) => {
          node.style.opacity = "1";
          node.style.transform = "none";
        });
      });
      scrubber.addEventListener('keydown', (ev) => {
        if (
          ev.key === ' ' ||
          ev.key === 'Enter' ||
          ev.key === 'ArrowLeft' ||
          ev.key === 'ArrowRight' ||
          ev.key === 'Home' ||
          ev.key === 'End'
        ) {
          ev.preventDefault();
        }
      });
      replayBtn.addEventListener('click', () => {
        if (!rm.matches && !document.hidden) raf = requestAnimationFrame(step);
      });
    }
    "#;
    let runtime_ok = validate_motion_runtime_script(valid_runtime);
    assert!(
        runtime_ok.passed,
        "valid motion runtime failed: {:?}",
        runtime_ok.violations
    );

    // 3. Print/Reduced-motion DOM frame reveal assertions (EC-E15-07, BS-04)
    assert!(verify_print_and_reduced_motion_reveal(&[MotionFrameSample {
        selector: ".hf-scene".to_string(),
        computed_opacity: 1.0,
        inline_opacity: Some(0.0),
        animation_play_state: "paused".to_string(),
        transition_duration_ms: 0.0,
        computed_transform: Some("none".to_string()),
        particle_visible: Some(false),
    }])
    .is_ok());

    let stuck_hidden = verify_print_and_reduced_motion_reveal(&[MotionFrameSample {
        selector: ".hf-scene".to_string(),
        computed_opacity: 0.0,
        inline_opacity: Some(0.0),
        animation_play_state: "running".to_string(),
        transition_duration_ms: 280.0,
        computed_transform: None,
        particle_visible: None,
    }])
    .expect_err("must fail stuck opacity:0 and running animation under print/reduced-motion");
    assert!(stuck_hidden
        .iter()
        .any(|v| v.code == "MOTION_EXPORT_STUCK_HIDDEN_FRAME"));
    assert!(stuck_hidden
        .iter()
        .any(|v| v.code == "MOTION_EXPORT_ANIMATION_STILL_RUNNING"));
    assert!(stuck_hidden
        .iter()
        .any(|v| v.code == "MOTION_EXPORT_NONZERO_TRANSITION"));

    // 4. RAF visibility & reduced-motion pause assertions (EC-E15-10, AC-05)
    assert!(verify_raf_visibility_and_reduced_motion_pause(&[
        RafRuntimeStateSample {
            document_hidden: false,
            reduced_motion: false,
            raf_active: true,
        },
        RafRuntimeStateSample {
            document_hidden: true,
            reduced_motion: false,
            raf_active: false,
        },
        RafRuntimeStateSample {
            document_hidden: false,
            reduced_motion: true,
            raf_active: false,
        },
    ])
    .is_ok());

    let leaked_raf = verify_raf_visibility_and_reduced_motion_pause(&[
        RafRuntimeStateSample {
            document_hidden: true,
            reduced_motion: false,
            raf_active: true,
        },
        RafRuntimeStateSample {
            document_hidden: false,
            reduced_motion: true,
            raf_active: true,
        },
    ])
    .expect_err("must reject RAF running while hidden or reduced-motion");
    assert!(leaked_raf
        .iter()
        .any(|v| v.code == "MOTION_RAF_ACTIVE_WHILE_HIDDEN"));
    assert!(leaked_raf
        .iter()
        .any(|v| v.code == "MOTION_RAF_ACTIVE_WITH_REDUCED_MOTION"));

    // 5. Complete canonical offline HyperFrames storyboard HTML passes end-to-end
    let clean_html = format!(
        r#"<!DOCTYPE html>
<html>
<head><title>HyperFrames Showcase</title><style>{CANONICAL_MOTION_PRINT_AND_REDUCED_CSS}</style></head>
<body>
  <main class="hf-stage" data-ff-id="ff-hf-stage">
    <section class="hf-scene" data-hf-reveal="true" data-ff-id="ff-hf-scene">
      <svg viewBox="0 0 420 120" role="img" aria-label="HyperFrames SVG Data Beam">
        <path class="hf-beam" d="M 24 60 C 140 20, 280 100, 396 60" fill="none" stroke="currentColor" stroke-width="2" />
        <text x="24" y="28" font-size="12" fill="currentColor">Frame 01 -> 100</text>
      </svg>
    </section>
    <div class="hf-controls" data-ff-id="ff-hf-controls">
      <button type="button" data-hf-action="replay" aria-label="Replay storyboard">Replay</button>
      <div role="slider" tabindex="0" aria-label="HyperFrames Scrubber" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div>
    </div>
  </main>
</body>
</html>"#
    );
    let (sanitized, sha) =
        sanitize_motion_storyboard_html(&clean_html).expect("canonical storyboard must pass");
    assert_eq!(sha.len(), 64);
    assert!(sanitized.contains("data-hf-action=\"replay\""));
    assert!(sanitized.contains("role=\"slider\""));
}


#[test]
fn motion_qc_closes_spacebar_aria_gpu_allowlist_csp_media_xmlns_and_transform_bypasses() {
    // 1. CRIT-01: Broken key === 'Space', missing Home/End/ArrowRight, incomplete ARIA slider, class="display" button
    let broken_space_runtime = r#"
    function mount(stage, scrubber) {
      let raf = 0;
      const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
      rm.addEventListener('change', () => { if (rm.matches) cancelAnimationFrame(raf); });
      document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); });
      window.addEventListener('beforeprint', () => { stage.style.opacity = "1"; });
      scrubber.addEventListener('keydown', (ev) => {
        if (ev.key === 'Space' || ev.key === 'Enter' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight' || ev.key === 'Home' || ev.key === 'End') {
          ev.preventDefault();
        }
      });
      requestAnimationFrame(() => {});
    }
    "#;
    let broken_space_rep = validate_motion_runtime_script(broken_space_runtime);
    assert!(!broken_space_rep.passed);
    assert!(broken_space_rep
        .violations
        .iter()
        .any(|v| v.code == "MOTION_SCRUBBER_BROKEN_SPACE_KEY"));

    let missing_keys_runtime = r#"
    function mount(stage, scrubber) {
      window.addEventListener('beforeprint', () => { stage.style.opacity = "1"; });
      scrubber.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'ArrowLeft') ev.preventDefault();
      });
    }
    "#;
    let missing_keys_rep = validate_motion_runtime_script(missing_keys_runtime);
    assert!(!missing_keys_rep.passed);
    assert!(!missing_keys_rep.has_keyboard_scrubber_handlers);

    let weak_scrubber_html = r#"
    <button type="button" class="display">Show</button>
    <div role="slider" tabindex="0" aria-valuenow="50"></div>
    "#;
    let scrubber_err = check_hyperframes_scrubber_controls(weak_scrubber_html)
        .expect_err("must reject class=display button and incomplete ARIA slider");
    assert!(scrubber_err
        .iter()
        .any(|v| v.code == "MOTION_MISSING_REPLAY_BUTTON"));
    assert!(scrubber_err
        .iter()
        .any(|v| v.code == "MOTION_MISSING_ACCESSIBLE_SCRUBBER"));

    let full_aria_html = r#"
    <button type="button" data-hf-action="replay">Restart</button>
    <div role="slider" tabindex="0" aria-labelledby="lbl" aria-valuemin="0" aria-valuemax="100" aria-valuenow="25"></div>
    "#;
    assert!(check_hyperframes_scrubber_controls(full_aria_html).is_ok());

    // 2. CRIT-02: GPU allowlist across transition / transition-property / @keyframes (including quoted & -moz-)
    let gpu_bypasses = [
        ".a { transition: none, width 200ms ease; }",
        ".b { transition: 200ms background-color ease; }",
        ".c { transition: 200ms ease; }",
        ".d { transition-property: transform, box-shadow; }",
        r#"@keyframes "slideIt" { from { color: red; } to { color: blue; } }"#,
        "@-moz-keyframes moveIt { from { left: 0; } to { left: 20px; } }",
    ];
    for css in gpu_bypasses {
        assert!(
            check_gpu_composited_motion(css).is_err(),
            "expected GPU allowlist to reject: {css}"
        );
    }
    assert!(check_gpu_composited_motion(
        ".ok { transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease; }"
    )
    .is_ok());

    // 3. HIGH-02: Security scanner delegation, network APIs, dynamic import/string timers, commented hooks
    for unsafe_js in [
        "window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); scrubber.onkeydown=(e)=>{ if(e.key===' '||e.key==='Enter'||e.key==='ArrowLeft'||e.key==='ArrowRight'||e.key==='Home'||e.key==='End'){} }; fetch('/api');",
        "window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); const x = new XMLHttpRequest();",
        "window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); const ws = new WebSocket('ws://localhost');",
        "window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); navigator.sendBeacon('/log');",
        "window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); import('./evil.js');",
        r#"window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); setTimeout("alert(1)", 10);"#,
        r#"window.addEventListener('beforeprint', () => { el.style.opacity='1'; }); const u = "//evil.com/x.js";"#,
    ] {
        let rep = validate_motion_runtime_script(unsafe_js);
        assert!(!rep.passed, "expected runtime script to reject: {unsafe_js}");
    }

    let commented_hooks = r#"
    function mount(stage, scrubber) {
      // window.addEventListener('beforeprint', () => { stage.style.opacity = '1'; });
      const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
      /* rm.addEventListener('change', () => {}); */
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) cancelAnimationFrame(1);
      });
      scrubber.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {}
      });
      requestAnimationFrame(() => {});
    }
    "#;
    let commented_rep = validate_motion_runtime_script(commented_hooks);
    assert!(!commented_rep.passed);
    assert!(!commented_rep.has_beforeprint_reveal);
    assert!(!commented_rep.has_raf_reduced_motion_guard);

    // 4. HIGH-02: Scoped @media print / reduced-motion freeze + comma-combined @media + comment stripping
    let commented_freeze = r#"
    /* @media print { .hf { opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; } } */
    .outside { opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }
    "#;
    assert!(check_motion_print_and_reduced_freeze_contract(commented_freeze).is_err());

    let comma_combined_freeze = r#"
    @media print, (prefers-reduced-motion: reduce) {
      .hf-scene {
        opacity: 1 !important;
        transform: none !important;
        transition: none !important;
        animation: none !important;
      }
    }
    "#;
    assert!(check_motion_print_and_reduced_freeze_contract(comma_combined_freeze).is_ok());

    // 5. MED-02: Exact xmlns scrubbing must not allow http://www.w3.org/2000/svg.evil.com
    let xmlns_spoof = r#"<img src="http://www.w3.org/2000/svg.evil.com/beacon.png" />"#;
    let spoof_rep = validate_and_sanitize_motion_html(xmlns_spoof, false);
    assert!(!spoof_rep.passed);
    assert!(spoof_rep
        .violations
        .iter()
        .any(|v| v.code == "MOTION_FORBIDDEN_REMOTE_URL"));

    // 6. LOW-01: Optional transform & particle freeze checks on MotionFrameSample
    let unfrozen_sample = verify_print_and_reduced_motion_reveal(&[MotionFrameSample {
        selector: ".hf-particles".to_string(),
        computed_opacity: 1.0,
        inline_opacity: None,
        animation_play_state: "paused".to_string(),
        transition_duration_ms: 0.0,
        computed_transform: Some("translate3d(0px, 16px, 0px)".to_string()),
        particle_visible: Some(true),
    }])
    .expect_err("must reject non-identity transform and visible particles under print freeze");
    assert!(unfrozen_sample
        .iter()
        .any(|v| v.code == "MOTION_EXPORT_NONZERO_TRANSFORM"));
    assert!(unfrozen_sample
        .iter()
        .any(|v| v.code == "MOTION_EXPORT_PARTICLE_VISIBLE"));
}
