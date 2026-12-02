// @story 16.1
// @implements AC-03, AC-04, AC-05 (Export Motion Runtime Parity, @media print + beforeprint Reveal, CSP SHA-256 Integrity, BoundedDomExecutionProbe)

use html_forge::export_bundler::{
    build_offline_csp_header_with_motion, bundle_offline_html, count_external_cdn_refs,
    ExportBundlerError, OfflineHtmlInput, COWOK_PARITY_MOTION_KINDS, MAX_BUNDLE_BYTES,
};
use html_forge::visual_qc::{
    discover_local_chromium_binary, BoundedDomExecutionProbe, DomProbeControlObservation,
    DomProbeStatus, InteractiveControlDefectCode, PooledCdpEvaluator, QcTargetKind, QcVerdict,
    VisualQcEvalInput, MAX_CDP_CONCURRENCY, MAX_CDP_RSS_MB, MAX_PROBE_CONTROLS, PROBE_TIMEOUT_MS,
    SETTLE_WAIT_MS,
};
use std::collections::BTreeMap;

#[test]
fn export_bundler_injects_parity_runtime_media_print_beforeprint_and_valid_csp_sha256() {
    let html = r#"<!DOCTYPE html><html><head><title>Story 16.1 Showcase</title></head><body>
      <section data-cowok-storyboard="hero" data-cowok-motion="reveal-up">
        <div data-cowok-frame="0">Frame 0</div>
        <div data-cowok-frame="100" hidden>Frame 100</div>
        <button type="button" data-cowok-motion="hyperframes-play">Play</button>
        <div data-cowok-motion="hyperframes-scrubber" role="slider" tabindex="0" aria-label="Scrubber" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
      </section>
      <canvas data-cowok-motion="constellation" width="640" height="240"></canvas>
      <div data-cowok-motion="parallax">Parallax Layer</div>
      <button type="button" data-cowok-motion="magnetic">Magnetic CTA</button>
      <div data-cowok-motion="pricing-toggle">
        <button type="button" data-cowok-billing="monthly" aria-pressed="true">Monthly</button>
        <button type="button" data-cowok-billing="annual" aria-pressed="false">Annual</button>
        <span data-cowok-billing-label data-cowok-label-monthly="Monthly" data-cowok-label-annual="Annual">Monthly</span>
        <span data-cowok-price data-cowok-price-monthly="$49" data-cowok-price-annual="$39">$49</span>
      </div>
      <button type="button" data-cowok-modal-open="spec-modal">Open</button>
      <div data-cowok-modal="spec-modal" hidden>
        <button type="button" data-cowok-motion="modal-close">Close</button>
      </div>
    </body></html>"#;

    let bundle = bundle_offline_html(&OfflineHtmlInput {
        title: "Parity Export".to_string(),
        html: html.to_string(),
        inline_css: None,
        cas_assets: BTreeMap::new(),
        enable_presenter: false,
        enable_motion_runtime: Some(true),
        max_bytes: None,
    })
    .expect("valid interactive showcase must export cleanly");

    assert!(bundle.byte_size <= MAX_BUNDLE_BYTES);
    assert_eq!(count_external_cdn_refs(&bundle.html_content), 0);
    assert_eq!(
        bundle.csp_header,
        build_offline_csp_header_with_motion(false, true)
    );
    assert!(bundle.csp_header.contains("script-src 'sha256-"));
    assert!(!bundle.csp_header.contains("script-src 'unsafe-inline'"));

    for expected in [
        "@media print",
        "opacity:1!important",
        "beforeprint",
        "hyperframes-play",
        "hyperframes-scrubber",
        "ArrowLeft",
        "ArrowRight",
        "data-cowok-price-annual",
        "data-cowok-billing-label",
        "data-cowok-modal-open",
        "modal-close",
        "parallax",
        "magnetic",
        "constellation",
    ] {
        assert!(
            bundle.html_content.contains(expected),
            "exported HTML missing '{expected}'"
        );
    }

    assert!(COWOK_PARITY_MOTION_KINDS.contains(&"hyperframes-play"));
    assert!(COWOK_PARITY_MOTION_KINDS.contains(&"hyperframes-scrubber"));
}

#[test]
fn export_bundler_blocks_broken_interactive_contracts_before_finalizing() {
    let broken_html = r#"<!DOCTYPE html><html><body>
      <button type="button" data-cowok-modal-open="missing-dialog">Open</button>
      <div data-cowok-motion="hyperframes-scrubber">Missing ARIA slider</div>
    </body></html>"#;

    let err = bundle_offline_html(&OfflineHtmlInput {
        title: "Broken Export".to_string(),
        html: broken_html.to_string(),
        inline_css: None,
        cas_assets: BTreeMap::new(),
        enable_presenter: false,
        enable_motion_runtime: Some(true),
        max_bytes: None,
    })
    .expect_err("broken interactive contract must block export");

    assert!(matches!(
        err,
        ExportBundlerError::InvalidInput(ref msg) if msg.contains("interactive contract validation failed")
    ));
}

#[test]
fn bounded_dom_execution_probe_enforces_bounds_reduced_motion_and_dead_control_fail_closed() {
    assert_eq!(MAX_PROBE_CONTROLS, 12);
    assert_eq!(PROBE_TIMEOUT_MS, 1500);
    assert_eq!(SETTLE_WAIT_MS, 150);
    assert_eq!(MAX_CDP_CONCURRENCY, 1);
    assert_eq!(MAX_CDP_RSS_MB, 250);

    // 1. Bounded at 12 controls & detects dead interactive controls
    let mut observations = Vec::new();
    for i in 0..16 {
        observations.push(DomProbeControlObservation {
            selector: format!("#btn-{i}"),
            control_kind: "button".to_string(),
            transitioned: i != 2,
            aria_or_dom_changed: i != 2,
            visual_style_changed: false,
            reduced_motion_active: true,
            navigation_intercepted: i == 0,
        });
    }
    let res = BoundedDomExecutionProbe::evaluate_observations(
        "<main><button id='btn-0'>Ok</button></main>",
        &observations,
        true,
        false,
        240,
    );
    assert_eq!(res.controls_probed, MAX_PROBE_CONTROLS);
    assert!(res.reduced_motion_checked);
    assert!(res.navigation_intercepted);
    assert_eq!(res.probe_status, DomProbeStatus::FailedDeadControl);
    assert!(res.defects.iter().any(|d| {
        d.selector == "#btn-2" && d.code == InteractiveControlDefectCode::DeadInteractiveControl
    }));

    // 2. Under prefers-reduced-motion, ARIA/DOM transitions PASS without false failure
    let reduced_ok = BoundedDomExecutionProbe::evaluate_observations(
        "<div data-cowok-motion='tabs'><button data-cowok-tab='a'>A</button><div data-cowok-panel='a'>A</div></div>",
        &[DomProbeControlObservation {
            selector: "[data-cowok-tab=\"a\"]".to_string(),
            control_kind: "tabs".to_string(),
            transitioned: false,
            aria_or_dom_changed: true,
            visual_style_changed: false,
            reduced_motion_active: true,
            navigation_intercepted: false,
        }],
        true,
        false,
        120,
    );
    assert_eq!(reduced_ok.probe_status, DomProbeStatus::Passed);
    assert!(reduced_ok.defects.is_empty());

    // 3. No browser binary -> UnverifiedNoBrowser when static linter passes
    let no_browser_eval = PooledCdpEvaluator::new(None);
    let nb_res = no_browser_eval.evaluate(&VisualQcEvalInput {
        target_kind: QcTargetKind::AppScreen,
        target_id: "screen-clean".to_string(),
        html: "<main><button data-cowok-modal-open='m1'>Open</button><div data-cowok-modal='m1' hidden>Hi</div></main>".to_string(),
        ..VisualQcEvalInput::default()
    });
    assert_eq!(nb_res.verdict, QcVerdict::UnverifiedNoBrowser);
    assert_eq!(
        nb_res.interactive_qc.as_ref().unwrap().probe_status,
        DomProbeStatus::UnverifiedNoBrowser
    );

    // 4. Static linter mismatch fails closed even without browser
    let bad_static = no_browser_eval.evaluate(&VisualQcEvalInput {
        target_kind: QcTargetKind::AppScreen,
        target_id: "screen-unpaired".to_string(),
        html: "<main><button data-cowok-modal-open='missing'>Open</button></main>".to_string(),
        ..VisualQcEvalInput::default()
    });
    assert_eq!(bad_static.verdict, QcVerdict::Fail);
    assert!(!bad_static.interactive_qc.as_ref().unwrap().linter_passed);

    // 5. If local Chromium exists, verify live BoundedDomExecutionProbe catches dead v6 button vs wired control!
    if let Some(chrome) = discover_local_chromium_binary() {
        let live_eval = PooledCdpEvaluator::new(Some(chrome.clone()));
        let dead_live = live_eval.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "v6-dead-btn".to_string(),
            html: "<!DOCTYPE html><html><body><main><button id='dead-v6-cta'>Dead Showcase CTA</button></main></body></html>".to_string(),
            viewports: vec![1440],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(dead_live.verdict, QcVerdict::Fail);
        let iqc = dead_live.interactive_qc.expect("interactive_qc present");
        assert_eq!(iqc.probe_status, DomProbeStatus::FailedDeadControl);
        assert!(iqc
            .defects
            .iter()
            .any(|d| d.code == InteractiveControlDefectCode::DeadInteractiveControl));

        // 6. HIGH-1 & HIGH-3: Case-insensitive </BODY> + canonical pricing-toggle & active tabs + single-toggle pass live probe!
        let canonical_recipes_html = r#"<!DOCTYPE html><html><head><title>Recipes</title></head><BODY>
          <div data-cowok-motion="pricing-toggle" data-annual="true">
            <button type="button" data-cowok-billing="annual" aria-pressed="true">Annual</button>
            <button type="button" data-cowok-billing="monthly" aria-pressed="false">Monthly</button>
            <span data-cowok-billing-label data-cowok-label-monthly="Monthly" data-cowok-label-annual="Annual">Annual</span>
            <span data-cowok-price data-cowok-price-monthly="$49" data-cowok-price-annual="$39">$39</span>
          </div>
          <div data-cowok-motion="tabs">
            <button type="button" data-cowok-tab="overview" aria-selected="true">Overview</button>
            <button type="button" data-cowok-tab="details" aria-selected="false">Details</button>
            <div data-cowok-tab-panel="overview">Overview Panel</div>
            <div data-cowok-tab-panel="details" hidden>Details Panel</div>
          </div>
          <button type="button" data-cowok-motion="pricing-toggle" data-annual="false">Single Toggle</button>
        </BODY></html>"#;
        let live_recipes = live_eval.evaluate(&VisualQcEvalInput {
            target_kind: QcTargetKind::AppScreen,
            target_id: "canonical-recipes-uppercase-body".to_string(),
            html: canonical_recipes_html.to_string(),
            viewports: vec![1440],
            ..VisualQcEvalInput::default()
        });
        assert_eq!(
            live_recipes.verdict,
            QcVerdict::Pass,
            "canonical pricing-toggle + active tabs with </BODY> must PASS: {:?}",
            live_recipes.issues
        );
        let r_iqc = live_recipes.interactive_qc.expect("interactive_qc");
        assert_eq!(r_iqc.probe_status, DomProbeStatus::Passed);
        assert!(r_iqc.controls_probed >= 5);
    }

    // 7. HIGH-1: timed_out == true and empty obs with interactive controls NEVER return Passed
    let timed_out_res = BoundedDomExecutionProbe::evaluate_observations(
        "<main><button id='b1'>Ok</button></main>",
        &[DomProbeControlObservation {
            selector: "#b1".to_string(),
            control_kind: "button".to_string(),
            transitioned: true,
            aria_or_dom_changed: true,
            visual_style_changed: false,
            reduced_motion_active: false,
            navigation_intercepted: false,
        }],
        false,
        true,
        PROBE_TIMEOUT_MS,
    );
    assert_eq!(
        timed_out_res.probe_status,
        DomProbeStatus::UnverifiedNoBrowser
    );

    let empty_obs_res = BoundedDomExecutionProbe::evaluate_observations(
        "<main><button id='b1'>Ok</button></main>",
        &[],
        false,
        false,
        10,
    );
    assert_eq!(
        empty_obs_res.probe_status,
        DomProbeStatus::FailedDeadControl
    );
}

#[test]
fn remediation_medium4_and_medium7_hidden_attr_and_hardened_export_contracts() {
    use html_forge::export_bundler::{check_export_interactive_contracts, COWOK_MOTION_RUNTIME_JS};
    use html_forge::{sanitize_html_with_profile, SanitizeProfile};

    // MEDIUM-4: hidden attribute survives AppPreview sanitization
    let raw = r#"<!DOCTYPE html><html><body>
      <div data-cowok-frame="100" hidden>Frame 100</div>
      <div data-cowok-tab-panel="t2" hidden>Tab 2</div>
      <div data-cowok-accordion-panel="a1" hidden>Acc 1</div>
    </body></html>"#;
    let (clean, _) = sanitize_html_with_profile(raw, SanitizeProfile::AppPreview)
        .expect("AppPreview sanitize succeeds");
    assert!(clean.contains("data-cowok-frame=\"100\" hidden"));
    assert!(clean.contains("data-cowok-tab-panel=\"t2\" hidden"));
    assert!(clean.contains("data-cowok-accordion-panel=\"a1\" hidden"));

    // MEDIUM-7: Hardened check_export_interactive_contracts
    assert!(COWOK_MOTION_RUNTIME_JS.contains("CSS.escape"));

    // Bare data-cowok-price without annual/monthly values fails
    let bare_price = r#"<div data-cowok-motion=" Pricing-Toggle " data-annual="true">
      <button data-cowok-billing="annual">Annual</button>
      <span data-cowok-price="$39">$39</span>
    </div>"#;
    let d1 = check_export_interactive_contracts(bare_price);
    assert!(d1.iter().any(|d| d.control_kind == "pricing-toggle"));

    // Cross-container tabs mismatch fails
    let cross_tabs = r#"
      <div data-cowok-motion="tabs"><button data-cowok-tab="a">A</button></div>
      <div data-cowok-motion="tabs"><div data-cowok-tab-panel="a">Panel A</div></div>
    "#;
    let d2 = check_export_interactive_contracts(cross_tabs);
    assert!(d2.iter().any(|d| d.control_kind == "tabs"));

    // Unrelated role="slider" does not pair hyperframes-play; empty modal-open fails; #modal normalizes
    let broken_misc = r##"
      <button data-cowok-motion="hyperframes-play">Play</button>
      <div role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="10" aria-valuenow="5"></div>
      <button data-cowok-modal-open="">Empty</button>
      <button data-cowok-modal-open="#m1">Valid Hash</button>
      <div data-cowok-modal="m1" hidden>Modal</div>
    "##;
    let d3 = check_export_interactive_contracts(broken_misc);
    assert!(d3.iter().any(|d| d.control_kind == "hyperframes-play"));
    assert_eq!(
        d3.iter().filter(|d| d.control_kind == "modal-open").count(),
        1
    );
}
