// @story 15.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (3d-shader & sprite-pixel JIT packs, tier1_index_sha256 invariance, WebGL multi-pane cap, deep .dispose(), pixel smoothing lock & frame-0 print freeze)

use plugin_host::creative_3d_sprite_qc::*;
use plugin_host::{
    mount_canonical_or_default_design_craft_plugin, UnifiedCatalogError, UnifiedSkillCatalog,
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
fn canonical_design_craft_mounts_3d_shader_and_sprite_pixel_optional_peers() {
    let mount = mount_canonical_or_default_design_craft_plugin(&workspace_root())
        .expect("canonical packages/design-craft must mount cleanly");

    for (id, expected_path) in [
        ("3d-shader", "optional-packs/3d-shader"),
        ("sprite-pixel", "optional-packs/sprite-pixel"),
    ] {
        let peer = mount
            .manifest
            .optional_peers
            .iter()
            .find(|p| p.id == id)
            .unwrap_or_else(|| panic!("{id} local-jit-pack must be declared in optionalPeers"));
        assert_eq!(peer.kind, "local-jit-pack");
        assert!(peer.repo_url.is_empty());
        assert!(peer.repo_url_opt().is_none());
        assert!(peer.is_local_jit_pack());
        assert_eq!(peer.local_path.as_deref(), Some(expected_path));
        assert!(!peer.default_opt_in);
        assert!(!peer.triggers.is_empty());
        assert!(!peer.negative_keywords.is_empty());
    }
}

#[test]
fn optional_3d_and_sprite_packs_preserve_tier1_index_sha256_and_enforce_vi_en_negative_guards() {
    let tmp_with_packs = tempfile::tempdir().expect("tempdir with packs");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp_with_packs.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp_with_packs.path().join("packages/builtin-skills/skills"),
    );

    let tmp_without_packs = tempfile::tempdir().expect("tempdir without packs");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp_without_packs.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp_without_packs
            .path()
            .join("packages/builtin-skills/skills"),
    );
    std::fs::remove_dir_all(
        tmp_without_packs
            .path()
            .join("packages/design-craft/optional-packs"),
    )
    .expect("remove optional-packs");
    let baseline_manifest_path = tmp_without_packs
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

    let cat_with = UnifiedSkillCatalog::discover(tmp_with_packs.path(), None, "tenant-15", None);
    let cat_without =
        UnifiedSkillCatalog::discover(tmp_without_packs.path(), None, "tenant-15", None);

    assert!(
        !cat_with
            .warnings()
            .iter()
            .any(|w| w.contains("3d-shader") || w.contains("sprite-pixel")),
        "3d-shader and sprite-pixel must discover cleanly with zero warnings, got {:?}",
        cat_with.warnings()
    );

    // BS-08: Installing optional packs MUST NOT mutate Zone-1 tier1_index_sha256 or catalog_sha256
    assert_eq!(
        cat_with.tier1_index_sha256(),
        cat_without.tier1_index_sha256(),
        "3d-shader & sprite-pixel must not pollute Zone-1 tier1_index_sha256"
    );
    assert_eq!(cat_with.catalog_sha256(), cat_without.catalog_sha256());

    let snap_base = cat_with.snapshot();
    let snap_crud = cat_with.filter_snapshot("Build CRUD admin table and login form");
    let snap_3d = cat_with.filter_snapshot("Create an interactive Three.js R3F GLSL shader hero");
    let snap_sprite = cat_with.filter_snapshot("Design an 8-bit pixel art sprite sheet");
    assert_eq!(snap_base.tier1_index_sha256, snap_crud.tier1_index_sha256);
    assert_eq!(snap_base.tier1_index_sha256, snap_3d.tier1_index_sha256);
    assert_eq!(snap_base.tier1_index_sha256, snap_sprite.tier1_index_sha256);

    // EC-E15-10: EN/VI 3D trigger activates 3d-shader only
    for prompt in [
        "Build an interactive Three.js R3F GLSL shader hero",
        "Tạo khối 3D với hiệu ứng shader WebGL",
    ] {
        let evals = cat_with.evaluate_jit_optional_packs(prompt, &[]);
        let eval_3d = evals
            .iter()
            .find(|e| e.pack_id == "3d-shader")
            .expect("3d-shader pack must be evaluated");
        assert!(eval_3d.active && eval_3d.jit_injected, "expected 3d-shader active for '{prompt}'");
        let eval_sprite = evals
            .iter()
            .find(|e| e.pack_id == "sprite-pixel")
            .expect("sprite-pixel pack must be evaluated");
        assert!(!eval_sprite.active, "sprite-pixel should stay inactive for '{prompt}'");
    }

    // EC-E15-10: EN/VI Pixel trigger activates sprite-pixel only
    for prompt in [
        "Create an 8-bit pixel art sprite sheet with step animation",
        "Thiết kế hoạt ảnh pixel sprite retro",
    ] {
        let evals = cat_with.evaluate_jit_optional_packs(prompt, &[]);
        let eval_sprite = evals
            .iter()
            .find(|e| e.pack_id == "sprite-pixel")
            .expect("sprite-pixel pack must be evaluated");
        assert!(
            eval_sprite.active && eval_sprite.jit_injected,
            "expected sprite-pixel active for '{prompt}'"
        );
        let eval_3d = evals
            .iter()
            .find(|e| e.pack_id == "3d-shader")
            .expect("3d-shader pack must be evaluated");
        assert!(!eval_3d.active, "3d-shader should stay inactive for '{prompt}'");
    }

    // Negative keyword guards block BOTH packs on CRUD/SaaS prompts
    for crud_prompt in [
        "CRUD admin table and login form",
        "Quản lý danh sách người dùng và bảng đơn giản",
    ] {
        let evals = cat_with.evaluate_jit_optional_packs(crud_prompt, &[]);
        for id in ["3d-shader", "sprite-pixel"] {
            let ev = evals.iter().find(|e| e.pack_id == id).unwrap();
            assert!(!ev.active && !ev.jit_injected, "{id} must stay inactive on '{crud_prompt}'");
            assert!(
                !ev.blocked_by_negative_keywords.is_empty(),
                "{id} must report negative keyword block on '{crud_prompt}'"
            );
        }
    }

    // Lazy Tier-2 / Tier-3 loading + path-jail traversal rejection
    let body_3d = cat_with
        .load_optional_pack_body("3d-shader")
        .expect("load 3d-shader SKILL.md");
    assert!(body_3d.contains(".dispose()"));
    let ref_3d = cat_with
        .load_optional_pack_reference("3d-shader", "references/r3f-webgl-hygiene.md")
        .expect("load r3f-webgl-hygiene.md");
    assert!(ref_3d.contains("webglcontextlost"));

    let body_sprite = cat_with
        .load_optional_pack_body("sprite-pixel")
        .expect("load sprite-pixel SKILL.md");
    assert!(body_sprite.contains("imageSmoothingEnabled"));
    let ref_sprite = cat_with
        .load_optional_pack_reference("sprite-pixel", "references/pixel-grid-step-motion.md")
        .expect("load pixel-grid-step-motion.md");
    assert!(ref_sprite.contains("@media print"));

    assert!(matches!(
        cat_with.load_optional_pack_reference("3d-shader", "../../plugin.json"),
        Err(UnifiedCatalogError::PathTraversal(_))
    ));
    assert!(matches!(
        cat_with.load_optional_pack_reference("sprite-pixel", "../../plugin.json"),
        Err(UnifiedCatalogError::PathTraversal(_))
    ));
}

#[test]
fn r3f_preflight_dependency_check_validates_required_packages() {
    let valid_pkg = r#"{
      "name": "hero-3d-app",
      "dependencies": {
        "react": "^18.3.0",
        "three": "^0.170.0",
        "@react-three/fiber": "^8.17.10"
      },
      "devDependencies": {
        "@react-three/drei": "^9.114.0"
      }
    }"#;
    let ok = check_r3f_package_json_preflight(valid_pkg);
    assert!(ok.passed, "expected valid preflight, got {:?}", ok.violations);
    assert!(ok.missing_dependencies.is_empty());

    let missing_pkg = r#"{
      "name": "hero-3d-app",
      "dependencies": {
        "react": "^18.3.0",
        "three": "^0.170.0",
        "@react-three/fiber": "^8.17.10"
      }
    }"#;
    let err = check_r3f_package_json_preflight(missing_pkg);
    assert!(!err.passed);
    assert_eq!(err.missing_dependencies, vec!["@react-three/drei"]);
    assert!(err.violations.iter().any(|v| v.code == "R3F_MISSING_DEPENDENCY"));

    let bad_json = check_r3f_package_json_preflight("{not valid json");
    assert!(!bad_json.passed);
    assert!(bad_json
        .violations
        .iter()
        .any(|v| v.code == "R3F_INVALID_PACKAGE_JSON"));
}

#[test]
fn three_d_shader_qc_enforces_ssr_lazy_deep_dispose_dpr_cap_zero_cdn_and_fallbacks() {
    let clean_r3f_source = r#"
import React, { Suspense, useEffect, useState } from 'react';
const LazySceneCanvas = React.lazy(() => import('./SceneCanvas'));

export function Hero3D() {
  const [lost, setLost] = useState(false);
  const canWebGL = typeof window !== 'undefined' && typeof WebGLRenderingContext !== 'undefined';

  useEffect(() => {
    const scene = new THREE.Scene();
    const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const renderTarget = new THREE.WebGLRenderTarget(128, 128);
    const renderer = new THREE.WebGLRenderer();
    const canvas = document.querySelector('canvas');
    const onLost = (e: Event) => { e.preventDefault(); setLost(true); };
    canvas?.addEventListener('webglcontextlost', onLost);
    return () => {
      canvas?.removeEventListener('webglcontextlost', onLost);
      scene.traverse((obj) => {
        obj.geometry?.dispose();
        obj.material?.map?.dispose();
        obj.material?.dispose();
      });
      texture?.dispose();
      renderTarget?.dispose();
      renderer?.dispose();
    };
  }, []);

  if (!canWebGL || lost) {
    return <svg viewBox="0 0 320 180"><rect width="320" height="180" /></svg>;
  }

  return (
    <>
      <style>{`@media print { .webgl-canvas { display: none !important; } .webgl-poster-fallback { display: block !important; } }`}</style>
      <Suspense fallback={<div className="webgl-poster-fallback">Loading 3D</div>}>
        <Canvas dpr={[1, 2]} />
      </Suspense>
    </>
  );
}
"#;
    let ok = validate_3d_shader_source(clean_r3f_source);
    assert!(ok.passed, "expected clean 3D source to pass, got {:?}", ok.violations);
    assert!(ok.has_ssr_guard);
    assert!(ok.has_lazy_suspense);
    assert!(ok.has_webgl_availability_guard);
    assert!(ok.has_context_lost_handler);
    assert!(ok.has_deep_dispose);
    assert!(ok.has_dpr_cap);
    assert!(ok.has_print_fallback);
    assert_eq!(ok.canvas_count, 1);
    assert!(!ok.has_remote_https_asset);

    // Unsafe source violating SSR, lazy/Suspense, shallow dispose, dpr=4, remote HDRI, >2 canvases, and print fallback
    let unsafe_r3f_source = r#"
import { Canvas } from '@react-three/fiber';
export function Bad3D() {
  useEffect(() => {
    geometry.dispose();
  }, []);
  const hdriUrl = "https://cdn.example.com/studio.hdr";
  return (
    <>
      <Canvas dpr={[1, 4]} />
      <Canvas dpr={3} />
      <Canvas dpr={3} />
    </>
  );
}
"#;
    let bad = validate_3d_shader_source(unsafe_r3f_source);
    assert!(!bad.passed);
    for expected_code in [
        "R3F_MISSING_SSR_GUARD",
        "R3F_MISSING_LAZY_SUSPENSE",
        "WEBGL_MISSING_AVAILABILITY_GUARD",
        "WEBGL_MISSING_CONTEXT_LOST_HANDLER",
        "R3F_STRICTMODE_CLEANUP_UNSAFE",
        "WEBGL_DPR_EXCEEDS_CAP",
        "WEBGL_FORBIDDEN_REMOTE_ASSET_URL",
        "WEBGL_MISSING_PRINT_FALLBACK",
        "WEBGL_CONCURRENT_CANVAS_CAP_EXCEEDED",
    ] {
        assert!(
            bad.violations.iter().any(|v| v.code == expected_code),
            "expected '{expected_code}' in {:?}",
            bad.violations
        );
    }

    // Shallow dispose with cleanup return still fails deep dispose rule
    let shallow_dispose = clean_r3f_source
        .replace("obj.material?.map?.dispose();", "")
        .replace("obj.material?.dispose();", "")
        .replace("texture?.dispose();", "")
        .replace("renderTarget?.dispose();", "")
        .replace("renderer?.dispose();", "")
        .replace("scene.traverse((obj) => {", "")
        .replace("material", "mesh");
    let shallow = validate_3d_shader_source(&shallow_dispose);
    assert!(!shallow.passed);
    assert!(shallow
        .violations
        .iter()
        .any(|v| v.code == "R3F_SHALLOW_OR_UNSAFE_DISPOSE"));
}

#[test]
fn tournament_multi_pane_caps_active_webgl_contexts_at_two_with_static_fallbacks() {
    let ok = validate_tournament_webgl_pane_cap(&[
        WebGlPaneSample {
            pane_id: "pane-a".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
        WebGlPaneSample {
            pane_id: "pane-b".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
        WebGlPaneSample {
            pane_id: "pane-c".to_string(),
            active_webgl_canvas: false,
            has_static_fallback: true,
        },
    ]);
    assert!(ok.passed);
    assert_eq!(ok.active_webgl_count, 2);
    assert_eq!(ok.max_allowed, MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES);

    let too_many_active = validate_tournament_webgl_pane_cap(&[
        WebGlPaneSample {
            pane_id: "pane-1".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
        WebGlPaneSample {
            pane_id: "pane-2".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
        WebGlPaneSample {
            pane_id: "pane-3".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
    ]);
    assert!(!too_many_active.passed);
    assert!(too_many_active
        .violations
        .iter()
        .any(|v| v.code == "WEBGL_TOURNAMENT_CONTEXT_CAP_EXCEEDED"));

    let missing_fallback = validate_tournament_webgl_pane_cap(&[
        WebGlPaneSample {
            pane_id: "pane-1".to_string(),
            active_webgl_canvas: true,
            has_static_fallback: true,
        },
        WebGlPaneSample {
            pane_id: "pane-bg".to_string(),
            active_webgl_canvas: false,
            has_static_fallback: false,
        },
    ]);
    assert!(!missing_fallback.passed);
    assert!(missing_fallback
        .violations
        .iter()
        .any(|v| v.code == "WEBGL_BACKGROUND_PANE_MISSING_STATIC_FALLBACK"));
}

#[test]
fn sprite_pixel_qc_enforces_smoothing_lock_integer_scale_step_motion_and_frame0_print_freeze() {
    let clean_sprite = r#"
<style>
.pixel-sprite {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  transform: scale(2);
  animation: walk 600ms steps(4, end) infinite;
}
@media print, (prefers-reduced-motion: reduce) {
  .pixel-sprite {
    animation: none !important;
    transition: none !important;
    transform: none !important;
    background-position: 0 0 !important;
  }
}
</style>
<canvas width="64" height="64"></canvas>
<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><rect x="0" y="0" width="4" height="4"/></svg>
<script type="module">
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;
ctx.scale(2, 2);
</script>
"#;
    let ok = validate_sprite_pixel_source(clean_sprite);
    assert!(ok.passed, "expected clean pixel sprite to pass, got {:?}", ok.violations);
    assert!(ok.uses_canvas);
    assert!(ok.uses_svg);
    assert!(ok.has_pixelated_rendering);
    assert!(ok.has_canvas_smoothing_disabled);
    assert!(ok.has_integer_scale);
    assert!(ok.has_step_animation);
    assert!(ok.has_print_and_reduced_motion_frame0_freeze);
    assert!(!ok.has_remote_https_asset);

    let blurry_sprite = r#"
<style>
.pixel-sprite {
  transform: scale(1.5);
  animation: walk 600ms ease-in-out infinite;
}
</style>
<canvas width="64" height="64"></canvas>
<svg viewBox="0 0 16.5 16"><rect x="0" y="0" width="4" height="4"/></svg>
<img src="https://cdn.example.com/sprite.png" />
<script type="module">
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = true;
</script>
"#;
    let bad = validate_sprite_pixel_source(blurry_sprite);
    assert!(!bad.passed);
    for expected_code in [
        "SPRITE_MISSING_PIXELATED_RENDERING",
        "SPRITE_CANVAS_SMOOTHING_ENABLED",
        "SPRITE_NON_INTEGER_SCALE",
        "SPRITE_NON_INTEGER_PIXEL_GRID",
        "SPRITE_MISSING_STEP_ANIMATION",
        "SPRITE_SMOOTH_EASING_FORBIDDEN",
        "SPRITE_MISSING_PRINT_FREEZE",
        "SPRITE_MISSING_REDUCED_MOTION_FREEZE",
        "SPRITE_MISSING_FRAME0_FREEZE_RULE",
        "SPRITE_FORBIDDEN_REMOTE_URL",
    ] {
        assert!(
            bad.violations.iter().any(|v| v.code == expected_code),
            "expected '{expected_code}' in {:?}",
            bad.violations
        );
    }
}


#[test]
fn creative_3d_and_sprite_qc_close_strictmode_dpr_semver_scale_interpolation_and_freeze_bypasses() {
    // 1. HIGH-04: Semver/workspace validation, peerDependencies, missing react, and combined helper
    let peer_and_workspace_pkg = r#"{
      "name": "workspace-3d-app",
      "peerDependencies": {
        "react": "workspace:*",
        "three": ">=0.170.0",
        "@react-three/fiber": "^8.17.10",
        "@react-three/drei": "~9.114.0"
      }
    }"#;
    assert!(check_r3f_package_json_preflight(peer_and_workspace_pkg).passed);

    let missing_react_pkg = r#"{
      "name": "no-react",
      "dependencies": {
        "three": "^0.170.0",
        "@react-three/fiber": "^8.17.10",
        "@react-three/drei": "^9.114.0"
      }
    }"#;
    let react_err = check_r3f_package_json_preflight(missing_react_pkg);
    assert!(!react_err.passed);
    assert_eq!(react_err.missing_dependencies, vec!["react"]);

    for bad_ver_pkg in [
        r#"{"dependencies":{"react":"^18.3.0","three":"","@react-three/fiber":"^8.0.0","@react-three/drei":"^9.0.0"}}"#,
        r#"{"dependencies":{"react":"^18.3.0","three":null,"@react-three/fiber":"^8.0.0","@react-three/drei":"^9.0.0"}}"#,
        r#"{"dependencies":{"react":"^18.3.0","three":"https://evil.com/three.tgz","@react-three/fiber":"^8.0.0","@react-three/drei":"^9.0.0"}}"#,
        r#"{"dependencies":{"react":"^18.3.0","three":"git+https://github.com/mrdoob/three.js.git","@react-three/fiber":"^8.0.0","@react-three/drei":"^9.0.0"}}"#,
        r#"{"dependencies":{"react":"^18.3.0","three":"file:../evil","@react-three/fiber":"^8.0.0","@react-three/drei":"^9.0.0"}}"#,
    ] {
        let rep = check_r3f_package_json_preflight(bad_ver_pkg);
        assert!(!rep.passed, "expected invalid version rejection for {bad_ver_pkg}");
        assert!(rep
            .violations
            .iter()
            .any(|v| v.code == "R3F_INVALID_DEPENDENCY_VERSION"));
    }

    // 2. CRIT-03: Math.min(2, dpr) + React.Suspense + lazy + combined helper
    let math_min_2_first = r#"
import React, { lazy } from 'react';
const Scene = lazy(() => import('./Scene'));
export function Hero() {
  const ok = typeof window !== 'undefined' && typeof WebGLRenderingContext !== 'undefined';
  useEffect(() => {
    const scene = new THREE.Scene();
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial();
    const texture = new THREE.Texture();
    const renderTarget = new THREE.WebGLRenderTarget(64, 64);
    const renderer = new THREE.WebGLRenderer();
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const canvas = renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
    return () => {
      scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      texture.dispose();
      renderTarget.dispose();
      renderer.dispose();
    };
  }, []);
  if (!ok) return <svg />;
  return (
    <>
      <style>{`@media print { .canvas-shell { display: none !important; } .poster-fallback { display: block !important; } }`}</style>
      <React.Suspense fallback={<div className="poster-fallback" />}>
        <Canvas dpr={Math.min(2, window.devicePixelRatio)} />
      </React.Suspense>
    </>
  );
}
"#;
    let full_report = validate_3d_shader_with_package_json(peer_and_workspace_pkg, math_min_2_first);
    assert!(
        full_report.passed,
        "expected Math.min(2, dpr) + React.Suspense + StrictMode cleanup to pass, got {:?}",
        full_report.violations
    );

    // 3. CRIT-03 & MED-02: Bypass attempts (unbounded DPR, spoofed preventDefault, commented print, outside dispose, xmlns spoof)
    let spoofed_3d = r#"
import React, { Suspense } from 'react';
const Scene = React.lazy(() => import('./Scene'));
// geometry.dispose(); material.dispose(); texture.dispose(); renderer.dispose();
export function Spoofed() {
  const can = typeof window !== 'undefined' && typeof WebGLRenderingContext !== 'undefined';
  form.addEventListener('submit', (e) => e.preventDefault());
  useEffect(() => {
    const renderer = new THREE.WebGLRenderer();
    renderer.setPixelRatio(window.devicePixelRatio);
    canvas.addEventListener('webglcontextlost', () => setLost(true));
    return () => { renderer.dispose(); };
  }, []);
  const url = "http://www.w3.org/2000/svg.evil.com/hdri.hdr";
  /* @media print { .c { display: none; } .fallback { display: block; } } */
  return (
    <Suspense fallback={<div />}>
      <Canvas dpr={[1, 2]} />
      <Canvas dpr={window.devicePixelRatio} />
    </Suspense>
  );
}
"#;
    let spoof_rep = validate_3d_shader_source(spoofed_3d);
    assert!(!spoof_rep.passed);
    for code in [
        "WEBGL_MISSING_CONTEXT_LOST_HANDLER",
        "R3F_SHALLOW_OR_UNSAFE_DISPOSE",
        "WEBGL_DPR_EXCEEDS_CAP",
        "WEBGL_FORBIDDEN_REMOTE_ASSET_URL",
        "WEBGL_MISSING_PRINT_FALLBACK",
    ] {
        assert!(
            spoof_rep.violations.iter().any(|v| v.code == code),
            "expected '{code}' in {:?}",
            spoof_rep.violations
        );
    }

    // 4. CRIT-04: Sprite scaleX/scaleY/scale3d/matrix/setTransform, leading-dot floats, SVG child coords, getContext('2d', opts), transitions, Web Animations, empty @media
    let bypass_sprite = r#"
<style>
.pixel-sprite {
  image-rendering: pixelated;
  transform: scaleX(1.5) scaleY(.5) scale3d(2, 1.5, 1) matrix(1.5, 0, 0, 1.5, 0, 0);
  transition: transform 200ms ease;
  animation: walk 600ms infinite;
}
/* @media print, (prefers-reduced-motion: reduce) { .pixel-sprite { animation: none !important; background-position: 0 0 !important; } } */
@media print { .pixel-sprite { animation: none; } }
@media (prefers-reduced-motion: reduce) {}
</style>
<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><rect x="0.5" y="0" width="4.5" height="4"/></svg>
<script type="module">
const ctx = canvas.getContext('2d', { alpha: false });
ctx.setTransform(1.5, 0, 0, 1.5, 0, 0);
el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-in-out' });
</script>
"#;
    let sprite_rep = validate_sprite_pixel_source(bypass_sprite);
    assert!(!sprite_rep.passed);
    for code in [
        "SPRITE_CANVAS_MISSING_SMOOTHING_LOCK",
        "SPRITE_NON_INTEGER_SCALE",
        "SPRITE_NON_INTEGER_PIXEL_GRID",
        "SPRITE_MISSING_STEP_ANIMATION",
        "SPRITE_SMOOTH_EASING_FORBIDDEN",
        "SPRITE_MISSING_FRAME0_FREEZE_RULE",
    ] {
        assert!(
            sprite_rep.violations.iter().any(|v| v.code == code),
            "expected '{code}' in {:?}",
            sprite_rep.violations
        );
    }

    // Animation name containing `ease` (e.g. `sprite-ease`) with valid `steps(4, end)` is allowed
    let sprite_named_ease = r#"
<style>
.pixel-sprite {
  image-rendering: pixelated;
  animation: sprite-ease 600ms steps(4, end) infinite;
}
@media print, (prefers-reduced-motion: reduce) {
  .pixel-sprite {
    animation: none !important;
    background-position: 0 0 !important;
  }
}
</style>
<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><rect x="0" y="0" width="4" height="4"/></svg>
"#;
    let sprite_named_ok = validate_sprite_pixel_source(sprite_named_ease);
    assert!(
        sprite_named_ok.passed,
        "animation name `sprite-ease` with steps(4, end) should pass, got {:?}",
        sprite_named_ok.violations
    );

    // 5. HIGH-01 / MED-01: `steps` trigger + expanded negativeKeywords across all packs
    let tmp = tempfile::tempdir().expect("tempdir");
    copy_dir_all(
        &workspace_root().join("packages/design-craft"),
        &tmp.path().join("packages/design-craft"),
    );
    copy_dir_all(
        &workspace_root().join("packages/builtin-skills/skills"),
        &tmp.path().join("packages/builtin-skills/skills"),
    );
    let cat = UnifiedSkillCatalog::discover(tmp.path(), None, "tenant-15-4", None);

    let eval_steps = cat.evaluate_jit_optional_packs("Animate sprite with steps(4, end)", &[]);
    let sp = eval_steps
        .iter()
        .find(|e| e.pack_id == "sprite-pixel")
        .expect("sprite-pixel present");
    assert!(sp.active, "expected 'steps' trigger to match 'steps(4, end)'");

    for blocked_prompt in [
        "Build a registration form and user profile",
        "Create a data table on the settings page",
        "Thiet ke bieu mau dang ky va hoa don",
        "Bang quan tri va form dang nhap trang cai dat",
    ] {
        let evals = cat.evaluate_jit_optional_packs(blocked_prompt, &[]);
        for id in ["motion-hyperframes", "3d-shader", "sprite-pixel"] {
            let ev = evals.iter().find(|e| e.pack_id == id).unwrap();
            assert!(
                !ev.active && !ev.blocked_by_negative_keywords.is_empty(),
                "expected {id} to be blocked on '{blocked_prompt}'"
            );
        }
    }
}
