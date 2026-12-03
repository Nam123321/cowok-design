// @story 16.4
// @implements AC-01, AC-02, AC-04 (3-Tier Governance, sceneview-web Opt-In Boundary, hyperframes Fallback, Air-Gapped & Zero-Clone Guards)

use plugin_host::{
    check_external_lookup_allowed, mount_canonical_or_default_design_craft_plugin,
    mount_design_craft_bundle_at, probe_external_cli_peer_with_airgapped,
    validate_cli_binary_and_args, DefaultMountError, GovernanceTier, OptionalPeerSpec,
    UnifiedSkillCatalog,
};
use std::path::{Path, PathBuf};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("plugin-host crate resides at crates/plugin-host")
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

fn count_files_recursive(dir: &Path) -> (usize, Vec<PathBuf>) {
    let mut files = Vec::new();
    if !dir.is_dir() {
        return (0, files);
    }
    for entry in std::fs::read_dir(dir).expect("read dir").flatten() {
        let p = entry.path();
        if p.is_dir() {
            let (_, sub) = count_files_recursive(&p);
            files.extend(sub);
        } else {
            files.push(p);
        }
    }
    (files.len(), files)
}

#[test]
fn three_tier_governance_and_optional_peer_validation_allow_peer_without_git_clone_hint() {
    let mount = mount_canonical_or_default_design_craft_plugin(&workspace_root())
        .expect("canonical packages/design-craft must mount with 3-tier peers");

    let hf = mount
        .manifest
        .optional_peers
        .iter()
        .find(|p| p.id == "hyperframes-peer")
        .expect("hyperframes-peer must be declared");
    assert_eq!(hf.kind, "external-cli-peer");
    assert_eq!(
        hf.resolved_governance_tier(),
        GovernanceTier::ExternalCliPeer
    );
    assert_eq!(hf.cli_binary.as_deref(), Some("hyperframes"));
    assert_eq!(hf.version_pin.as_deref(), Some("0.4.0"));
    assert_eq!(hf.healthcheck_args, vec!["--version"]);
    assert!(hf.install_hint.is_none());

    let sv = mount
        .manifest
        .optional_peers
        .iter()
        .find(|p| p.id == "sceneview-web")
        .expect("sceneview-web must be declared");
    assert_eq!(
        sv.resolved_governance_tier(),
        GovernanceTier::OptInSpecialist
    );
    assert!(!sv.default_opt_in, "sceneview-web must default to false");
    assert!(sv.repo_url.is_empty());

    // Local/peer OptionalPeerSpec deserializes cleanly without installHint or repoUrl
    let parsed: OptionalPeerSpec = serde_json::from_str(
        r#"{
          "id": "custom-cli-peer",
          "kind": "external-cli-peer",
          "governanceTier": "EXTERNAL_CLI_PEER",
          "cliBinary": "custom-render",
          "versionPin": "1.2.3",
          "healthcheckArgs": ["--version"],
          "purpose": "External peer",
          "fallback": "skills/craft/stageshow-slide/SKILL.md"
        }"#,
    )
    .expect("peer without installHint or repoUrl must deserialize cleanly");
    assert_eq!(
        parsed.resolved_governance_tier(),
        GovernanceTier::ExternalCliPeer
    );
}

#[test]
fn sceneview_web_default_opt_in_false_and_boundary_separation_from_3d_shader() {
    let catalog = UnifiedSkillCatalog::discover(&workspace_root(), None, "tenant-164", None);
    let base_snap = catalog.snapshot();

    let sv_meta = base_snap
        .optional_peers
        .iter()
        .find(|p| p.pack_id == "sceneview-web")
        .expect("sceneview-web metadata present");
    assert_eq!(sv_meta.governance_tier, GovernanceTier::OptInSpecialist);
    assert!(!sv_meta.default_opt_in);
    assert!(!sv_meta.opt_in_enabled);
    assert!(!sv_meta.active);

    // Explicitly opting into sceneview-web keeps Zone-1 tier1_index_sha256 byte-identical
    let opt_in_snap = catalog.snapshot_with_optional_peers(None, &["sceneview-web"]);
    assert_eq!(base_snap.tier1_index_sha256, opt_in_snap.tier1_index_sha256);
    assert_eq!(base_snap.catalog_sha256, opt_in_snap.catalog_sha256);
    let sv_opt_in = opt_in_snap
        .optional_peers
        .iter()
        .find(|p| p.pack_id == "sceneview-web")
        .unwrap();
    assert!(sv_opt_in.opt_in_enabled);
    assert!(sv_opt_in.active);

    // .glb / .3mf / AR prompt activates sceneview-web ONLY (not 3d-shader)
    let evals_glb = catalog.evaluate_jit_optional_packs(
        "Build an interactive .glb and .3mf AR viewer for product inspection",
        &[],
    );
    let sv_glb = evals_glb
        .iter()
        .find(|e| e.pack_id == "sceneview-web")
        .unwrap();
    let r3f_glb = evals_glb.iter().find(|e| e.pack_id == "3d-shader").unwrap();
    assert!(sv_glb.active && sv_glb.jit_injected);
    assert!(
        !r3f_glb.active,
        "3d-shader must stay off for .glb/.3mf AR viewer"
    );

    // Three.js / R3F / GLSL prompt activates 3d-shader ONLY (not sceneview-web)
    let evals_r3f = catalog
        .evaluate_jit_optional_packs("Build an interactive Three.js R3F GLSL shader hero", &[]);
    let sv_r3f = evals_r3f
        .iter()
        .find(|e| e.pack_id == "sceneview-web")
        .unwrap();
    let r3f_r3f = evals_r3f.iter().find(|e| e.pack_id == "3d-shader").unwrap();
    assert!(r3f_r3f.active && r3f_r3f.jit_injected);
    assert!(
        !sv_r3f.active,
        "sceneview-web must stay off for procedural Three.js/R3F"
    );

    // CRUD prompt keeps both inactive and Zone-1 hash identical
    let crud_snap = catalog.filter_snapshot("Build CRUD admin table and login form");
    assert_eq!(base_snap.tier1_index_sha256, crud_snap.tier1_index_sha256);
    let sv_crud = crud_snap
        .optional_peers
        .iter()
        .find(|p| p.pack_id == "sceneview-web")
        .unwrap();
    assert!(!sv_crud.active);
}

#[test]
fn rejects_shell_wrappers_and_opt_in_default_true_on_sceneview_web() {
    for bad_bin in [
        "sh",
        "bash",
        "zsh",
        "hyperframes;rm -rf /",
        "/bin/hyperframes",
    ] {
        let err = validate_cli_binary_and_args("hyperframes-peer", bad_bin, Some("0.4.0"), &[])
            .unwrap_err();
        assert!(matches!(err, DefaultMountError::InvalidOptionalPeer(_)));
    }
    for bad_arg in ["-c", "echo && evil", "--version;id", "$(whoami)"] {
        let err = validate_cli_binary_and_args(
            "hyperframes-peer",
            "hyperframes",
            Some("0.4.0"),
            &[bad_arg.to_string()],
        )
        .unwrap_err();
        assert!(matches!(err, DefaultMountError::InvalidOptionalPeer(_)));
    }

    let tmp = tempfile::tempdir().expect("tempdir");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp.path().join("packages/design-craft"),
    );
    let manifest_path = tmp.path().join("packages/design-craft/plugin.json");
    let orig = std::fs::read_to_string(&manifest_path).expect("read plugin.json");
    let mut parsed: serde_json::Value = serde_json::from_str(&orig).expect("parse json");
    for peer in parsed["optionalPeers"].as_array_mut().unwrap() {
        if peer["id"] == "sceneview-web" {
            peer["defaultOptIn"] = serde_json::json!(true);
        }
    }
    std::fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&parsed).unwrap(),
    )
    .unwrap();
    let err = mount_design_craft_bundle_at(tmp.path(), "packages/design-craft").unwrap_err();
    assert!(
        matches!(err, DefaultMountError::InvalidOptionalPeer(_)),
        "OPT_IN_SPECIALIST with defaultOptIn=true must be rejected, got {err:?}"
    );
}

#[test]
fn hyperframes_missing_cli_fallback_airgapped_guard_and_zero_clone_check() {
    // Missing hyperframes binary returns deterministic CSS/DOM storyboard fallback label
    let probe = probe_external_cli_peer_with_airgapped(
        "hyperframes-peer",
        "hyperframes-nonexistent-binary-164",
        Some("0.4.0"),
        &["--version".to_string()],
        Some("hyperframes CLI missing — using CSS/DOM storyboard fallback"),
        true,
    );
    assert_eq!(probe.status, "missing");
    assert!(!probe.available);
    assert!(probe.fallback_active);
    assert!(probe.airgapped);
    assert_eq!(
        probe.fallback_label.as_deref(),
        Some("hyperframes CLI missing — using CSS/DOM storyboard fallback")
    );

    // Silent binary returning exit 0 with empty stdout/stderr must NOT be marked available
    // Pass an explicit non-version arg so GNU coreutils `true` does not print `--version` banner on Linux CI.
    let silent_probe = probe_external_cli_peer_with_airgapped(
        "silent-peer",
        "echo",
        Some("1.0.0"),
        &["-n".to_string()],
        None,
        true,
    );
    assert!(
        !silent_probe.available,
        "empty stdout/stderr must not spoof available peer"
    );

    // Real binary emitting version text is verified with captured stdout rather than blind pin copy
    let echo_probe = probe_external_cli_peer_with_airgapped(
        "echo-peer",
        "echo",
        Some("0.0.0-blind"),
        &["v0.4.2".to_string()],
        None,
        true,
    );
    assert!(echo_probe.available);
    assert_eq!(echo_probe.status, "available");
    assert_eq!(echo_probe.version_pin, "v0.4.2");

    // Air-gapped guard blocks outbound lookup when COWOK_AIRGAPPED=1
    let airgap_err =
        check_external_lookup_allowed("https://github.com/sceneview/sceneview", true).unwrap_err();
    assert!(matches!(airgap_err, DefaultMountError::AirgappedBlocked(_)));

    // Zero-clone static check: sceneview-web and hyperframes-peer contain only thin adapter files (manifest.json + SKILL.md)
    let root = workspace_root();
    for pack_name in ["sceneview-web", "hyperframes-peer"] {
        let pack_dir = root
            .join("packages/design-craft/optional-packs")
            .join(pack_name);
        let (count, files) = count_files_recursive(&pack_dir);
        assert_eq!(
            count, 2,
            "{pack_name} must contain only manifest.json & SKILL.md (zero vendored upstream files), found {files:?}"
        );
        for file in files {
            let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("");
            assert!(
                matches!(ext, "json" | "md"),
                "unexpected vendored source extension in {pack_name}: {}",
                file.display()
            );
        }
    }
    assert!(
        !root
            .join("packages/design-craft/optional-packs/sceneview-web/android")
            .exists()
            && !root
                .join("packages/design-craft/optional-packs/sceneview-web/filament")
                .exists()
    );
}
